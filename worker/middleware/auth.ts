import { createMiddleware } from 'hono/factory';
import type { Context } from 'hono';
import { DRIVE_PATH, COMMAND } from '../paths';
import { HTTPException } from 'hono/http-exception';
import { getCookie } from 'hono/cookie';
import type { AppEnv, Env } from '../types';
import { settings, emailAllowed } from '../settings';
import { tokenKey } from '../services/oauth';
import { knownName, record } from '../services/activity';
export const COOKIE = 'amaterasu_admin';
export const VIEWER_COOKIE = 'amaterasu_viewer';
/** Default session length; SESSION_DAYS overrides it. */
export const SESSION_TTL = 8 * 60 * 60;
const encoder = new TextEncoder();
export function base64url(bytes: Uint8Array) { return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', ''); }
export function unbase64url(value: string) { return Uint8Array.from(atob(value.replaceAll('-', '+').replaceAll('_', '/')), c => c.charCodeAt(0)); }
export async function safeEqual(a: string, b: string) {
  const [x, y] = await Promise.all([a, b].map(value => crypto.subtle.digest('SHA-256', encoder.encode(value))));
  // Workers provides timingSafeEqual; the fixed-length fallback also supports Node test execution.
  if ('timingSafeEqual' in crypto.subtle) return crypto.subtle.timingSafeEqual(x, y);
  const left = new Uint8Array(x), right = new Uint8Array(y);
  let difference = 0;
  for (let i = 0; i < left.length; i++) difference |= left[i] ^ right[i];
  return difference === 0;
}
async function hmacKey(parts: (string | undefined)[]) {
  return crypto.subtle.importKey('raw', await crypto.subtle.digest('SHA-256', encoder.encode(parts.map(p => p || '').join('\0'))), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}
// Each key covers the credentials it grants, so changing any of them signs everyone out. The Google credentials make
// the key secret even when administrators have no password and sign in with Google only.
const sessionKey = (env: Env) => hmacKey(['amaterasu-session', env.ADMIN_USERNAME || 'admin', env.ADMIN_PASSWORD, settings(env).adminEmails.join(','), tokenKey(env)]);
const viewerKey = (env: Env) => { const s = settings(env); return hmacKey(['amaterasu-viewer', JSON.stringify(s.viewers), s.googleViewers.join(','), s.adminEmails.join(','), tokenKey(env)]); };
const sign = async (key: CryptoKey, text: string) => base64url(new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(text))));
async function check(key: CryptoKey, text: string, signature: string) { try { return await crypto.subtle.verify('HMAC', key, unbase64url(signature), encoder.encode(text)); } catch { return false; } }

export const sessionSeconds = (env: Env) => settings(env).sessionSeconds;
export async function signSession(env: Env, expires = Date.now() + sessionSeconds(env) * 1000) {
  return `${expires}.${await sign(await sessionKey(env), String(expires))}`;
}
export async function verifySession(env: Env, token = '') {
  if (!settings(env).adminEnabled) return false;
  const match = /^(\d{13})\.([A-Za-z0-9_-]{43})$/.exec(token);
  if (!match || Number(match[1]) <= Date.now() || Number(match[1]) > Date.now() + sessionSeconds(env) * 1000) return false;
  return check(await sessionKey(env), match[1], match[2]);
}

/** Viewer identity: a username, or "google:<email>" for Google sign-in. */
export async function signViewer(env: Env, user: string, expires = Date.now() + sessionSeconds(env) * 1000) {
  const payload = `${expires}.${base64url(encoder.encode(user))}`;
  return `${payload}.${await sign(await viewerKey(env), payload)}`;
}
export async function verifyViewer(env: Env, token = ''): Promise<string> {
  const match = /^(\d{13})\.([A-Za-z0-9_-]{1,700})\.([A-Za-z0-9_-]{43})$/.exec(token);
  if (!match || Number(match[1]) <= Date.now() || Number(match[1]) > Date.now() + sessionSeconds(env) * 1000) return '';
  if (!await check(await viewerKey(env), `${match[1]}.${match[2]}`, match[3])) return '';
  let user = ''; try { user = new TextDecoder().decode(unbase64url(match[2])); } catch { return ''; }
  const s = settings(env);
  // A removed account loses access at once, even with an unexpired cookie.
  if (user.startsWith('google:')) return s.googleLogin && emailAllowed(user.slice(7), [...s.googleViewers, ...s.adminEmails]) ? user : '';
  return s.viewers.some(v => v.username === user) ? user : '';
}
export async function checkViewerPassword(env: Env, username: string, password: string) {
  let found = '';
  for (const account of settings(env).viewers) {
    const valid = await Promise.all([safeEqual(username, account.username), safeEqual(password, account.password)]);
    if (valid.every(Boolean)) found = account.username;
  }
  return found;
}

/** For Workers pasted into the dashboard, which have no LOGIN_LIMITER binding. */
// shortcut: counts per running copy of the Worker, so a wide attack gets more than 10 tries; add the binding if that matters.
const tries = new Map<string, { count: number; until: number }>();
function counted(ip: string) {
  if (!ip) return true;
  const now = Date.now(), entry = tries.get(ip);
  if (entry && entry.until > now) return ++entry.count <= 10;
  if (tries.size >= 2000) for (const [key, value] of tries) if (value.until <= now) tries.delete(key);
  tries.set(ip, { count: 1, until: now + 60_000 }); return true;
}
/** Caps password guesses per IP (10 a minute, set in wrangler.jsonc). Call before checking any password. */
export async function throttle(c: Context<AppEnv>) {
  const limiter = c.env.LOGIN_LIMITER, ip = c.req.header('CF-Connecting-IP') || '';
  if (!(limiter ? (await limiter.limit({ key: ip || 'unknown' })).success : counted(ip))) throw new HTTPException(429, { message: 'Too many password attempts. Wait a minute and try again.' });
}

export const session = createMiddleware<AppEnv>(async (c, next) => {
  c.set('admin', await verifySession(c.env, getCookie(c, COOKIE)));
  c.set('viewer', await verifyViewer(c.env, getCookie(c, VIEWER_COOKIE)));
  await next();
});
export const requireAdmin = createMiddleware<AppEnv>(async (c, next) => {
  if (!settings(c.env).adminEnabled) throw new HTTPException(503, { message: 'Admin access is not configured.' });
  if (!c.get('admin')) throw new HTTPException(401, { message: 'Sign in as an administrator to continue.' });
  await next();
});
export const sameOrigin = createMiddleware<AppEnv>(async (c, next) => {
  if (!['GET', 'HEAD', 'OPTIONS'].includes(c.req.method)) {
    const origin = c.req.header('Origin');
    if ((origin && origin !== new URL(c.req.url).origin) || c.req.header('Sec-Fetch-Site') === 'cross-site') throw new HTTPException(403, { message: 'Cross-site requests are refused.' });
  }
  await next();
});
/** The name and password in a request's HTTP Basic header. */
function basicAuth(c: Context<AppEnv>) {
  try { const decoded = new TextDecoder().decode(Uint8Array.from(atob((c.req.header('Authorization') || '').replace(/^Basic /i, '')), x => x.charCodeAt(0))); const colon = decoded.indexOf(':'); if (colon >= 0) return { user: decoded.slice(0, colon), password: decoded.slice(colon + 1) }; } catch { /* Invalid credentials are rejected by the caller. */ }
  return { user: '', password: '' };
}
const proven = new Set<string>();
const credentials = async (user: string, password: string) => base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(user + '\0' + password))));
function prove(id: string) { if (proven.size >= 500) proven.clear(); proven.add(id); }
/**
 * Basic sign-in on file links and the API. Download managers open many connections at once, so only wrong passwords
 * count here: after ten in a minute, this address can't try another one.
 */
async function checkDownloader(c: Context<AppEnv>) {
  const { user, password } = basicAuth(c); if (!user) return '';
  const id = await credentials(user, password), ip = c.req.header('CF-Connecting-IP'), key = ip ? 'basic ' + ip : '', wrong = tries.get(key);
  if (!proven.has(id) && wrong && wrong.until > Date.now() && wrong.count >= 10) throw new HTTPException(429, { message: 'Too many password attempts. Wait a minute and try again.' });
  const viewer = await checkViewerPassword(c.env, user, password);
  if (viewer) prove(id); else { proven.delete(id); counted(key); }
  return viewer;
}
/**
 * Basic sign-in for WebDAV, as a visitor or the administrator. Every guess counts towards the password limit. A
 * name and password that worked here before don't, because these apps send them with every request.
 */
export async function checkBasic(c: Context<AppEnv>) {
  const { user, password } = basicAuth(c); if (!user) return false;
  const id = await credentials(user, password);
  if (!proven.has(id)) await throttle(c);
  const viewer = await checkViewerPassword(c.env, user, password);
  const admin = !!c.env.ADMIN_PASSWORD && (await Promise.all([safeEqual(user, c.env.ADMIN_USERNAME || 'admin'), safeEqual(password, c.env.ADMIN_PASSWORD)])).every(Boolean);
  if (!viewer && !admin) { proven.delete(id); record(c, 'sign-in-failed', [{}], 'WebDAV', knownName(c.env, user)); return false; }
  const first = !proven.has(id);
  prove(id); c.set('admin', admin); c.set('viewer', viewer); if (first) record(c, 'sign-in', [{}], 'WebDAV'); return true;
}
export function isPrivateIndex(env: Env) { return settings(env).privateIndex; }
const MEDIA = /^\/(?:api\/)?(?:raw|thumb|export)\/([A-Za-z0-9_-]{1,128})/;
type Kind = 'open' | 'page' | 'api' | 'media' | 'signed';
/** What a request reaches: the app's pages, its API, a file, or a signed download link. */
function classify(c: Context<AppEnv>, path: string): Kind {
  const url = new URL(c.req.url), read = c.req.method === 'GET' || c.req.method === 'HEAD';
  if (path.startsWith('/api/auth/') || ['/api/config', '/api/manifest.webmanifest', '/logout'].includes(path)) return 'open';
  // A share link carries its own permission, and /dav asks for a sign-in itself.
  if (path.startsWith('/api/share/') || path === '/dav' || path.startsWith('/dav/')) return 'open';
  if (path === '/download.aspx') return 'signed';
  if (MEDIA.test(path)) return 'media';
  if (path.startsWith('/api/') || path === '/findpath' || (path === '/' && url.searchParams.has('driveid'))) return 'api';
  const command = COMMAND.exec(path);
  if (command) return read && command[2] === 'search' ? 'page' : 'api';
  const drive = DRIVE_PATH.exec(path);
  if (drive) return !read ? 'api' : !drive[2] || drive[2].endsWith('/') || url.searchParams.has('a') ? 'page' : 'media';
  return 'page';
}
const STRICT: Kind[] = ['api', 'media', 'signed', 'page', 'open'];
export const viewerGate = createMiddleware<AppEnv>(async (c, next) => {
  if (!isPrivateIndex(c.env) || c.get('admin') || c.get('viewer')) return next();
  // Some routes match the address as it was sent and others its decoded form (`/%61pi/` is `/api/`), so the stricter answer counts.
  const kinds = [classify(c, new URL(c.req.url).pathname), classify(c, c.req.path)], kind = STRICT.find(k => kinds.includes(k))!, s = settings(c.env);
  // The app's pages hold no Drive data and must load to show the sign-in page; the API and file links stay gated.
  if (kind === 'open' || kind === 'page') return next();
  // Signed download links stand on their own, unless anonymous downloads are turned off.
  if (kind === 'signed' && s.anonymousLinks) return next();
  if (kind === 'media' && !s.protectLinks) return next();
  // Download managers can still use HTTP Basic authentication on file links.
  const user = await checkDownloader(c);
  if (user) { c.set('viewer', user); return next(); }
  // The app shows its own sign-in page; only direct file links ask the browser for a password.
  const file = kind === 'media' || kind === 'signed';
  return c.json({ error: 'Viewer sign-in required.', signIn: true }, 401, file ? { 'WWW-Authenticate': 'Basic realm="Amaterasu Index", charset="UTF-8"' } : {});
});
