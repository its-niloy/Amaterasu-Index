import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import app from '../worker/index';
import { signSession, signViewer } from '../worker/middleware/auth';
import { fakeDrive } from './fake-drive';
import { byDay, describe } from '../ui/src/lib/activity';
import type { ActivityEntry, ActivityPage } from '../shared/types';

/** The parts of D1 the Worker uses, on Node's own SQLite. */
function d1(db = new DatabaseSync(':memory:')) {
  const prepare = (sql: string) => { let values: never[] = []; const statement = { bind: (...v: never[]) => { values = v; return statement; }, run: async () => { const r = db.prepare(sql).run(...values); return { meta: { last_row_id: Number(r.lastInsertRowid) } }; }, all: async () => ({ results: db.prepare(sql).all(...values) }) }; return statement; };
  return { db, binding: { prepare, batch: async (list: { run(): unknown }[]) => { const out = []; for (const s of list) out.push(await s.run()); return out; } } as unknown as D1Database };
}
async function setup(t: TestContext, extra: Record<string, unknown> = {}) {
  const fake = fakeDrive(), { db, binding } = d1(); t.mock.method(globalThis, 'fetch', fake.fetcher);
  Object.assign(fake.env, { ACTIVITY: binding, INDEX_USERS: JSON.stringify([{ username: 'ana', password: 'ana-password' }]), INDEX_PUBLIC: 'true', ...extra });
  const pending: Promise<unknown>[] = [], ctx = { waitUntil: (p: Promise<unknown>) => { pending.push(p); }, passThroughOnException() {}, props: {} } as unknown as ExecutionContext;
  const admin = `amaterasu_admin=${await signSession(fake.env)}`, ana = `amaterasu_viewer=${await signViewer(fake.env, 'ana')}`;
  const call = async (path: string, cookie = '', body?: unknown, init: RequestInit = {}) => { const response = await app.request('https://index.test' + path, { ...init, method: init.method || (body ? 'POST' : 'GET'), headers: { ...(cookie ? { Cookie: cookie } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}), ...init.headers as Record<string, string> }, ...(body ? { body: JSON.stringify(body) } : {}) }, fake.env, ctx); await Promise.all(pending.splice(0)); return response; };
  const read = async (query = '') => await (await call('/api/activity' + query, admin)).json() as ActivityPage;
  const lines = async (query = '') => (await read(query)).entries.map(e => [e.who, e.action, e.item, e.detail].join('|')).reverse();
  return { fake, db, admin, ana, call, read, lines };
}
test('the history is for administrators, and is off until a database is connected', async t => {
  const { fake, ana, call, read } = await setup(t);
  assert.equal((await call('/api/activity')).status, 401); assert.equal((await call('/api/activity', ana)).status, 401);
  assert.deepEqual(await read(), { enabled: true, entries: [] }, 'empty before the first entry makes the table');
  delete fake.env.ACTIVITY;
  assert.deepEqual(await read(), { enabled: false, entries: [] });
});
test('sign-ins are recorded, and a name that is not an account is never kept', async t => {
  const { call, lines } = await setup(t);
  await call('/api/auth/login', '', { username: 'admin', password: 'test-password' });
  await call('/api/auth/login', '', { username: 'admin', password: 'wrong' });
  await call('/api/auth/viewer', '', { username: 'ana', password: 'ana-password' });
  await call('/api/auth/viewer', '', { username: 'my-secret-password', password: '' });
  assert.deepEqual(await lines(), ['admin|sign-in||Password', 'admin|sign-in-failed||Password', 'ana|sign-in||Password', '|sign-in-failed||Password']);
});
test('every change is recorded with its item, and failed or skipped items are left out', async t => {
  const { fake, admin, call, lines } = await setup(t);
  fake.files.push({ id: 'b', name: 'b.txt', mimeType: 'text/plain', parents: ['root-id'] }, { id: 'c', name: 'c.txt', mimeType: 'text/plain', parents: ['root-id'], capabilities: { canTrash: false } });
  await call('/api/manage/folder', admin, { path: '/', name: 'New' });
  await call('/api/manage/rename', admin, { path: '/', id: 'b', name: 'bee.txt' }, { method: 'PATCH' });
  await call('/api/manage/trash', admin, { path: '/', ids: ['b', 'c'] });
  await call('/api/manage/restore', admin, { path: '/', ids: ['b'] });
  await call('/api/manage/copy', admin, { path: '/', ids: ['b'], to: '/Projects/' });
  await call('/api/manage/move', admin, { path: '/', ids: ['c'], to: '/Projects/' }, { method: 'PATCH' });
  await call('/api/share', admin, { id: 'file-a', expires: Date.now() + 86400_000, password: 'x' });
  const session = await (await call('/api/uploads/session', admin, { name: 'up.bin', size: 4, path: '/' })).json() as { token: string };
  const sent = await call('/api/uploads/chunk', admin, undefined, { method: 'PUT', headers: { 'X-Upload-Token': session.token, 'Content-Range': 'bytes 0-3/4', 'Content-Length': '4' }, body: 'four' });
  assert.equal(sent.status, 201);
  const all = await lines();
  assert.deepEqual(all.filter(l => !l.includes('guest-link')), ['admin|folder|New|', 'admin|rename|bee.txt|b.txt', 'admin|trash|bee.txt|', 'admin|restore|bee.txt|', 'admin|copy|bee.txt|Projects', 'admin|move|c.txt|Projects', 'admin|upload|up.bin|']);
  assert.match(all.find(l => l.includes('guest-link'))!, /^admin\|guest-link\|notes\.md\|\d{13} password$/);
  assert.deepEqual(await lines('?kind=sign-ins'), []); assert.equal((await lines('?kind=changes')).length, 8);
});
test('one download is one entry, however many requests it takes; previews and refusals are none', async t => {
  const { fake, ana, call, lines } = await setup(t, { WEBDAV: 'true' });
  const file = `dl-${Math.random()}`.replace('.', ''); fake.files.push({ id: file, name: 'big.zip', mimeType: 'application/zip', size: '8', parents: ['root-id'], capabilities: { canDownload: true } });
  await call(`/api/raw/${file}`, ana);
  for (const Range of ['bytes=0-3', 'bytes=4-7', 'bytes=0-3']) await call(`/api/raw/${file}?download=1`, ana, undefined, { headers: { Range } });
  await call(`/api/raw/${file}?download=1`, '', undefined, { headers: { 'CF-Connecting-IP': '192.0.2.1' } });
  await call(`/api/raw/${file}?download=1`, '', undefined, { headers: { 'CF-Connecting-IP': '192.0.2.2' } });
  await call('/api/raw/outside?download=1', ana);
  await call('/dav/big.zip', '', undefined, { method: 'HEAD' }); await call('/dav/big.zip');
  assert.deepEqual(await lines('?kind=downloads'), ['ana|download|big.zip|', '|download|big.zip|', '|download|big.zip|', '|download|big.zip|webdav']);
});
test('the last 24 hours are counted by kind of person, with sizes and errors', async t => {
  const { fake, db, admin, ana, call, read } = await setup(t), tag = String(Math.random()).slice(2);
  for (const n of [1, 2]) fake.files.push({ id: 'g' + n + tag, name: n + '.zip', mimeType: 'application/zip', size: String(n * 1000), parents: ['root-id'], capabilities: { canDownload: true } });
  assert.equal((await read()).summary, undefined);
  for (const n of [1, 2]) await call(`/api/raw/g${n}${tag}?download=1`, admin);
  await call(`/api/raw/g1${tag}?download=1`, ana); await call(`/api/raw/g2${tag}?download=1`);
  t.mock.method(globalThis, 'fetch', async () => new Response('secret upstream body', { status: 500 }));
  for (let i = 0; i < 2; i++) assert.ok((await call(`/api/raw/g1${tag}?download=1`, admin)).status >= 500);
  db.prepare("INSERT INTO activity (at, role, who, action, item, item_id, size, detail) VALUES (?, 'guest', '', 'download', 'older', '', 9999, '')").run(Date.now() - 25 * 3600_000);
  const { summary, entries } = await read();
  assert.deepEqual(summary, { saved: 6, rows: [{ role: 'admin', action: 'download', count: 2, size: 3000 }, { role: 'admin', action: 'error', count: 1, size: 0 }, { role: 'visitor', action: 'download', count: 1, size: 1000 }, { role: 'guest', action: 'download', count: 1, size: 2000 }] });
  const failed = entries.filter(e => e.action === 'error'); assert.equal(failed.length, 1); assert.ok(!JSON.stringify(failed).includes('secret'));
  const errors = await read('?kind=errors'); assert.equal(errors.entries.length, 1); assert.equal(errors.summary, undefined);
});
test('a broken database never stops what someone is doing', async t => {
  const { fake, admin, call } = await setup(t, { ACTIVITY: { prepare: () => { throw new Error('D1 daily limit'); }, batch: async () => { throw new Error('D1 daily limit'); } } });
  t.mock.method(console, 'error', () => {});
  assert.equal((await call('/api/manage/trash', admin, { path: '/Projects/', ids: ['file-a'] })).status, 200); assert.ok(fake.files.find(f => f.id === 'file-a')!.trashed);
  assert.equal((await call('/api/auth/login', '', { username: 'admin', password: 'test-password' })).status, 200);
});
test('pages go back in time, entries end after 90 days, and a flood of downloads cannot push out changes', async t => {
  const { db, admin, call, read } = await setup(t);
  await call('/api/manage/folder', admin, { path: '/', name: 'First' });
  const add = db.prepare("INSERT INTO activity (id, at, role, who, action, item, item_id, size, detail) VALUES (?, ?, 'guest', ?, ?, ?, ?, 0, ?)"), now = Date.now();
  for (let i = 2; i <= 120; i++) add.run(i, now, '', 'download', 'f' + i, '', '');
  const first = await read(), second = await read('?before=' + first.next), third = await read('?before=' + second.next);
  assert.deepEqual([first.entries.length, second.entries.length, third.entries.length, third.next], [50, 50, 20, undefined]);
  assert.equal(new Set([...first.entries, ...second.entries, ...third.entries].map(e => e.id)).size, 120);
  add.run(121, now - 91 * 86400_000, 'admin', 'trash', 'old', '', ''); assert.ok(!(await read()).entries.some(e => e.item === 'old'));
  add.run(59_999, now, '', 'download', 'late', '', ''); await call('/api/manage/folder', admin, { path: '/', name: 'Later' });
  assert.deepEqual((db.prepare('SELECT item FROM activity ORDER BY id').all() as { item: string }[]).map(r => r.item), ['First', 'late', 'Later'], 'the cleanup removed old entries and the oldest downloads only');
});
test('entries read as plain sentences under the right day', () => {
  const entry = (action: ActivityEntry['action'], who = '', detail = '', at = 0): ActivityEntry => ({ id: at, at, who, action, item: 'x', itemId: 'x', detail });
  const say = (e: ActivityEntry) => { const d = describe(e); return [d.who, d.did, 'x', d.after].join(' ').trim(); };
  assert.equal(say(entry('rename', 'ana', 'old.txt')), 'ana renamed “old.txt” to x');
  assert.equal(say(entry('download', '', 'guest')), 'A guest downloaded x from a guest link');
  assert.match(say(entry('sign-in-failed', 'ana', 'WebDAV')), /^Someone tried to sign in as ana with a wrong password/, 'whoever typed it may not be ana');
  assert.match(say(entry('guest-link', 'admin', '1800000000000 password')), /^admin made a guest link for x until .*2027, with a password$/);
  const now = new Date(2027, 0, 2, 12), at = (d: number, h: number) => new Date(2027, 0, d, h).getTime();
  assert.deepEqual(byDay([entry('trash', '', '', at(2, 9)), entry('trash', '', '', at(1, 23)), entry('trash', '', '', at(1, 1)), entry('trash', '', '', at(-3, 1))], now).map(d => [d.label, d.entries.length]), [['Today', 1], ['Yesterday', 2], [new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(at(-3, 1)), 1]]);
});
