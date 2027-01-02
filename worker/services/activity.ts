// What people do in the index, for the admin's Activity history page. Kept in a Cloudflare D1 database bound as
// ACTIVITY. Without that binding nothing is recorded, and nothing else changes.
import type { Context } from 'hono';
import type { ActivityAction, ActivityPage, ActivityRole, ActivitySummary } from '../../shared/types';
import { settings, emailAllowed } from '../settings';
import type { AppEnv, Env } from '../types';

const PAGE = 50, DAY = 86400_000;
export const KEEP_DAYS = 90;
// Anyone can cause these on a public index, so they have their own limit and can't push out what admins did.
const NOISY = "('download', 'sign-in-failed', 'error')", KEEP_NOISY = 50_000;
const KINDS: Record<string, string> = {
  'sign-ins': "action IN ('sign-in', 'sign-in-failed')", downloads: "action = 'download'", errors: "action = 'error'",
  changes: "action NOT IN ('sign-in', 'sign-in-failed', 'download', 'error')"
};
const TABLE = 'CREATE TABLE IF NOT EXISTS activity (id INTEGER PRIMARY KEY, at INTEGER NOT NULL, role TEXT NOT NULL, who TEXT NOT NULL, action TEXT NOT NULL, item TEXT NOT NULL, item_id TEXT NOT NULL, size INTEGER NOT NULL, detail TEXT NOT NULL)';
const store = (env: Env) => typeof env.ACTIVITY?.prepare === 'function' ? env.ACTIVITY : null;

/** The account behind a request, or '' when nobody is signed in. */
function account(c: Context<AppEnv>) {
  const viewer = c.get('viewer') || '', email = viewer.startsWith('google:') ? viewer.slice(7) : '';
  // A Google administrator has both sessions; someone who typed the admin password may also be signed in as a visitor.
  if (c.get('admin') && !(email && emailAllowed(email, settings(c.env).adminEmails))) return c.env.ADMIN_USERNAME || 'admin';
  return email || viewer;
}
const roleOf = (c: Context<AppEnv>): ActivityRole => c.get('admin') ? 'admin' : c.get('viewer') ? 'visitor' : 'guest';
/** A typed name, only if the account exists: people sometimes type their password in the name box. */
export const knownName = (env: Env, name: unknown) => typeof name === 'string' && (name === (env.ADMIN_USERNAME || 'admin') || settings(env).viewers.some(v => v.username === name)) ? name : '';

// Download managers and players ask for one file many times. Repeats count once per running copy of the Worker.
const recent = new Map<string, number>();
function repeated(key: string, span: number) {
  const now = Date.now(); if ((recent.get(key) || 0) > now) return true;
  if (recent.size >= 2000) recent.clear();
  recent.set(key, now + span); return false;
}
/** Writes after the response is on its way. A full or broken database never stops what the person was doing. */
export function record(c: Context<AppEnv>, action: ActivityAction, items: { id?: string; name?: string; size?: string | number }[] = [{}], detail = '', who = account(c), role = roleOf(c)) {
  const db = store(c.env); if (!db || !items.length) return;
  const at = Date.now();
  const write = async () => {
    const insert = () => db.batch(items.map(item => db.prepare('INSERT INTO activity (at, role, who, action, item, item_id, size, detail) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').bind(at, role, who, action, (item.name || '').slice(0, 500), item.id || '', Number(item.size) || 0, detail.slice(0, 500))));
    const results = await insert().catch(async error => { if (!/no such table/i.test(String(error))) throw error; await db.prepare(TABLE).run(); return insert(); });
    const last = results.at(-1)!.meta.last_row_id;
    if (last % 2000 < items.length) await db.prepare(`DELETE FROM activity WHERE at < ? OR (action IN ${NOISY} AND id <= ?)`).bind(at - KEEP_DAYS * DAY, last - KEEP_NOISY).run();
  };
  const done = write().catch(error => console.error('Activity history: ' + (error instanceof Error ? error.message : error)));
  // Node tests have no execution context.
  try { c.executionCtx.waitUntil(done); } catch { /* It still runs. */ }
}
/** A file leaving the index. Later parts of one download, and checks without a body, are not downloads of their own. */
export function recordDownload(c: Context<AppEnv>, file: { id: string; name: string; size?: string }, detail = '') {
  if (!store(c.env) || c.req.method !== 'GET' || !/^(bytes=0-.*)?$/.test(c.req.header('Range') || '')) return;
  const who = account(c);
  // The network address only tells visitors apart here, in memory. It is never saved.
  if (!repeated([who, c.req.header('CF-Connecting-IP'), file.id, detail].join('\0'), 3600_000)) record(c, 'download', [file], detail, who);
}
/** Something went wrong on our side or Google's. A page that keeps retrying counts once a minute. */
export function recordError(c: Context<AppEnv>, message: string) {
  if (store(c.env) && !repeated([account(c), c.req.header('CF-Connecting-IP'), message].join('\0'), 60_000)) record(c, 'error', [{}], message);
}
// shortcut: reads every saved entry (at most about 50,000 plus changes), well inside D1's free daily reads; add an index on `at` if the history grows.
async function summarize(db: D1Database): Promise<ActivitySummary> {
  const since = Date.now() - DAY, { results } = await db.prepare('SELECT role, action, COUNT(*) AS saved, SUM(at >= ?) AS count, SUM(CASE WHEN at >= ? THEN size ELSE 0 END) AS size FROM activity GROUP BY role, action').bind(since, since).all<ActivitySummary['rows'][number] & { saved: number }>();
  const order = ['admin', 'visitor', 'guest'];
  return { saved: results.reduce((sum, row) => sum + row.saved, 0), rows: results.filter(row => row.count).sort((a, b) => order.indexOf(a.role) - order.indexOf(b.role) || b.count - a.count).map(({ role, action, count, size }) => ({ role, action, count, size })) };
}
export async function readActivity(env: Env, kind: string, before: number): Promise<ActivityPage> {
  const db = store(env); if (!db) return { enabled: false, entries: [] };
  const where = ['at >= ?', ...(before ? ['id < ?'] : []), ...(Object.hasOwn(KINDS, kind) ? [KINDS[kind]] : [])].join(' AND ');
  const query = db.prepare(`SELECT id, at, who, action, item, item_id AS itemId, detail FROM activity WHERE ${where} ORDER BY id DESC LIMIT ${PAGE + 1}`).bind(Date.now() - KEEP_DAYS * DAY, ...(before ? [before] : []));
  // The page keeps the summary while it filters or loads more, so only the first view works it out.
  const empty = (error: unknown) => { if (/no such table/i.test(String(error))) return undefined; throw error; };
  const [rows = [], summary] = await Promise.all([query.all<ActivityPage['entries'][number]>().then(r => r.results, empty), kind || before ? undefined : summarize(db).catch(empty)]);
  return { enabled: true, ...(summary ? { summary } : {}), entries: rows.slice(0, PAGE), ...(rows.length > PAGE ? { next: rows[PAGE - 1].id } : {}) };
}
