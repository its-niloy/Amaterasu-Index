import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import app from '../worker/index';
import { base64url, signSession } from '../worker/middleware/auth';
import { passwordCookie } from '../worker/services/folder-passwords';
import { settings } from '../worker/settings';
import { fakeDrive } from './fake-drive';
import { FOLDER_MIME, type DriveFile } from '../shared/types';

const text = (id: string, name: string, parent: string): DriveFile => ({ id, name, mimeType: 'text/plain', size: '4', parents: [parent], capabilities: { canDownload: true } });
const dir = (id: string, name: string, parent?: string): DriveFile => ({ id, name, mimeType: FOLDER_MIME, ...(parent ? { parents: [parent] } : {}) });
async function setup(t: TestContext, extra: Record<string, unknown> = {}) {
  const fake = fakeDrive(); t.mock.method(globalThis, 'fetch', fake.fetcher); Object.assign(fake.env, extra);
  const admin = `amaterasu_admin=${await signSession(fake.env)}`;
  const call = (path: string, init: RequestInit & { json?: unknown } = {}) => app.request('https://index.test' + path, { ...init, ...(init.json ? { method: init.method || 'POST', body: JSON.stringify(init.json) } : {}), headers: { ...(init.json ? { 'Content-Type': 'application/json' } : {}), ...init.headers as Record<string, string> } }, fake.env);
  const names = async (path: string, init?: RequestInit) => ((await (await call(path, init)).json()) as { files: DriveFile[] }).files.map(f => f.name);
  return { fake, admin, call, names };
}
/** `.password` files by folder, which the plain fake never returns. */
function locks(t: TestContext, fake: ReturnType<typeof fakeDrive>, passwords: Record<string, string>) {
  t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input)), q = url.searchParams.get('q') || '';
    if (q.includes("name = '.password'")) { const asked = [...q.matchAll(/'([^']+)' in parents/g)].map(m => m[1]); return Response.json({ files: Object.keys(passwords).filter(id => !asked.length || asked.includes(id)).map(id => ({ id: 'pw-' + id, parents: [id] })) }); }
    const lock = /\/files\/pw-([^/?]+)$/.exec(url.pathname); if (lock) return new Response(passwords[lock[1]]);
    return fake.fetcher(input, init);
  });
}

test('an administrator cookie cannot be made from public facts when sign-in is with Google only', async t => {
  const { fake, call } = await setup(t, { ADMIN_PASSWORD: '', GOOGLE_LOGIN: 'true', ADMIN_EMAILS: 'owner@example.com' });
  const encoder = new TextEncoder(), expires = String(Date.now() + 3600_000);
  const key = await crypto.subtle.importKey('raw', await crypto.subtle.digest('SHA-256', encoder.encode(['amaterasu-session', 'admin', '', 'owner@example.com'].join('\0'))), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const forged = `${expires}.${base64url(new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(expires))))}`;
  const admin = async (token: string) => ((await (await call('/api/auth/session', { headers: { Cookie: 'amaterasu_admin=' + token } })).json()) as { admin: boolean }).admin;
  assert.equal(await admin(forged), false); assert.equal(await admin(await signSession(fake.env)), true);
});
test('writing an address with encoded letters does not skip the sign-in of a private index', async t => {
  const { call } = await setup(t, { INDEX_PUBLIC: 'false', PROTECT_FILE_LINK: '1' });
  for (const path of ['/api/files', '/%61pi/files', '/a%70i/search?q=notes&path=/Projects/', '/%61pi/recent', '/%61pi/file/file-a', '/%61pi/raw/file-a', '/r%61w/file-a', '/raw/file-a']) assert.equal((await call(path)).status, 401, path);
  assert.equal((await call('/login')).status, 200); assert.equal((await call('/%61pi/config')).status, 200);
});
test('a mistake in the access settings closes the index instead of opening it', async t => {
  const { fake } = await setup(t), access = (extra: Record<string, unknown>) => settings({ ...fake.env, ...extra } as typeof fake.env);
  for (const INDEX_USERS of ['[{"username":"ana","password":"x"},]', '{}', '[{"username":"ana"}]']) assert.equal(access({ INDEX_USERS }).privateIndex, true, INDEX_USERS);
  assert.deepEqual(access({ INDEX_USERS: '[{"username":"ana","password":1234}]' }).viewers, [{ username: 'ana', password: '1234' }]);
  for (const INDEX_PUBLIC of ['False', ' false ', '0', 'no']) assert.equal(access({ INDEX_PUBLIC }).privateIndex, true, INDEX_PUBLIC);
  assert.equal(access({ INDEX_PUBLIC: 'TRUE', INDEX_PASSWORD: 'x' }).privateIndex, false);
  assert.equal(access({ INDEX_USERS: '[]', DRIVES: '[]' }).privateIndex, false); assert.equal(access({ DRIVES: '[]' }).drives[0].id, 'root');
  for (const DRIVES of ['[{"id":"folder-a","name":"A"},]', '[{"id":"https://drive.google.com/drive/folders/folder-a","name":"A"}]']) assert.equal((await app.request('https://index.test/api/files', {}, { ...fake.env, DRIVES })).status, 503);
  // Cloudflare can store these as real JSON and booleans.
  const typed = { ...fake.env, INDEX_PUBLIC: false, DRIVES: [{ id: 'folder-a', name: 'A' }] };
  assert.equal((await app.request('https://index.test/api/files', {}, typed)).status, 401);
  assert.equal(((await (await app.request('https://index.test/api/files', {}, { ...typed, INDEX_PUBLIC: true })).json()) as { folder: DriveFile }).folder.id, 'folder-a');
});
test('whole-drive search and Recently added stay inside the configured folder', async t => {
  const { fake, names, call } = await setup(t);
  fake.files.push(text('backup', 'notes from a computer backup.md', 'computer'), text('own', 'notes top.md', 'root-id'));
  assert.deepEqual((await names('/api/search?scope=drive&q=notes')).sort(), ['notes top.md', 'notes.md']);
  assert.deepEqual((await names('/api/recent')).sort(), ['notes top.md', 'notes.md']);
  // A folder someone shared with this account has no parents either, and is not My Drive.
  fake.files.push(dir('shared', 'Shared with me'), text('inside', 'notes shared.md', 'shared')); fake.env.DRIVE_ID = 'shared';
  assert.deepEqual(await names('/api/search?scope=drive&q=notes'), ['notes shared.md']); assert.deepEqual(await names('/api/recent'), ['notes shared.md']);
  assert.ok(!fake.calls.some(call => call.url.searchParams.get('fields')?.includes('emailAddress')));
  assert.deepEqual(Object.keys(await (await call('/0:quota')).json() as object), ['storageQuota']);
  assert.ok(!fake.calls.some(call => call.url.searchParams.get('fields')?.includes('emailAddress')), 'never asks who owns the Drive');
});
test('the password of an inner folder does not open the locked folder around it', async t => {
  const { fake, call } = await setup(t, { FOLDER_PASSWORDS: 'true' });
  fake.files.push(dir('outer', 'A', 'root-id'), dir('inner', 'B', 'outer'), text('secret', 'secret.txt', 'outer'), text('open', 'open.txt', 'inner'));
  locks(t, fake, { outer: 'one', inner: 'two' });
  const unlock = await call('/api/unlock', { json: { path: '/A/B/', id: 'inner', password: 'two' } }), cookie = { Cookie: unlock.headers.get('Set-Cookie')!.split(';')[0] };
  assert.ok(cookie.Cookie.startsWith(passwordCookie('inner')));
  assert.equal((await call('/api/files?path=/A/B/', { headers: cookie })).status, 200);
  assert.equal((await call('/api/search?path=/A/B/&q=secret&rootId=outer', { headers: cookie })).status, 401);
  assert.equal(((await (await call('/api/search?path=/A/B/&q=open', { headers: cookie })).json()) as { files: unknown[] }).files.length, 1);
  assert.equal(((await (await call('/api/sizes?path=/')).json()) as { sizes: Record<string, number | null> }).sizes.outer, null, 'a locked size stays secret');
});
test('unlocking the top folder also opens whole-drive search', async t => {
  const { fake, call, names } = await setup(t, { FOLDER_PASSWORDS: 'true' }); locks(t, fake, { 'root-id': 'top' });
  assert.deepEqual(await names('/api/search?scope=drive&q=notes'), []);
  const Cookie = (await call('/api/unlock', { json: { path: '/', password: 'top' } })).headers.get('Set-Cookie')!.split(';')[0];
  assert.deepEqual(await names('/api/search?scope=drive&q=notes', { headers: { Cookie } }), ['notes.md']);
});
test('a write never lands in a different folder than the one on screen', async t => {
  const { fake, admin, call } = await setup(t, { DRIVES: JSON.stringify([{ id: 'root-id', name: 'One' }]) }), headers = { Cookie: admin }, before = fake.files.length;
  assert.equal((await call('/api/manage/folder?drive=1', { headers, json: { path: '/', name: 'New' } })).status, 404);
  assert.equal((await call('/api/manage/folder', { headers, json: { path: '/', folderId: 'folder-b', name: 'New' } })).status, 409);
  assert.equal((await call('/api/uploads/session', { headers, json: { path: '/Projects/', folderId: 'root-id', name: 'a.txt', size: 1 } })).status, 409);
  assert.equal(fake.files.length, before);
});
test('file links work with many drives', async t => {
  const drives = Array.from({ length: 25 }, (_, i) => ({ id: 'drive-' + i, name: 'Drive ' + i }));
  const { fake, call } = await setup(t, { DRIVES: JSON.stringify(drives) });
  fake.files.push(...drives.map(d => dir(d.id, d.name)), dir('d1', 'a', 'drive-24'), dir('d2', 'b', 'd1'), dir('d3', 'c', 'd2'), text('deep', 'deep.txt', 'd3'));
  const response = await call('/api/file/deep'); assert.equal(response.status, 200);
  const { path, drive } = await response.json() as { path: string; drive: number }; assert.deepEqual([path, drive], ['/a/b/c/deep.txt', 24]);
  assert.equal((await call('/api/file/outside')).status, 404);
});
test('names with slashes open, and new names still cannot have them', async t => {
  const { fake, admin, call, names } = await setup(t); fake.files.push(dir('acdc', 'AC/DC', 'root-id'), text('ride', 'on/off.txt', 'acdc'));
  assert.deepEqual(await names('/api/files?path=/AC%252FDC/'), ['on/off.txt']);
  assert.equal((await call('/api/item?path=/AC%252FDC/on%252Foff.txt')).status, 200); assert.equal((await call('/0:/AC%2FDC/on%2Foff.txt')).status, 200);
  assert.equal((await call('/api/manage/folder', { headers: { Cookie: admin }, json: { path: '/', name: 'a/b' } })).status, 400);
  assert.equal((await call('/api/files?path=/%252e%252e/')).status, 400);
});
test('after Google sign-in only this site can follow', async t => {
  const { call } = await setup(t, { GOOGLE_LOGIN: 'true', GOOGLE_LOGIN_USERS: '*' });
  const back = async (to: string) => { const cookie = (await call('/api/auth/google?to=' + encodeURIComponent(to))).headers.get('Set-Cookie')!; return atob(cookie.split(';')[0].split('.')[1].replaceAll('-', '+').replaceAll('_', '/')); };
  for (const to of ['/\t/evil.example/x', '//evil.example', '/\\evil.example', '/.//evil.example', 'https://evil.example/']) assert.equal(await back(to), '/', to);
  assert.equal(await back('/0:/Projects/?a=view#top'), '/0:/Projects/?a=view#top');
});
test('bad requests get a clear answer, not a server error', async t => {
  const { fake, call } = await setup(t);
  for (const q of ['after:2026-02-31', 'type:constructor', 'before:soon']) assert.equal((await call('/api/search?scope=drive&q=' + q)).status, 400, q);
  for (const q of ['notes after:2026', 'notes before:2026-03']) assert.equal((await call('/api/search?scope=drive&q=' + encodeURIComponent(q))).status, 200, q);
  assert.ok(fake.calls.some(c => c.url.searchParams.get('q')?.includes("modifiedTime < '2026-03-01T00:00:00'")));
  assert.equal((await call('/api/files?sort=constructor')).status, 200);
  const form = { 'Content-Type': 'application/x-www-form-urlencoded' };
  assert.equal((await call('/0:/', { method: 'POST', headers: form, body: 'password=' + 'x'.repeat(20_000) })).status, 413);
  assert.equal((await call('/0:/', { method: 'POST', headers: { 'Content-Type': 'multipart/form-data' }, body: 'x' })).status, 400);
  assert.equal((await call('/0:/', { method: 'POST', headers: form, body: 'password=' })).status, 200);
});
test('a download that is already complete is told so, and an ended Google token is replaced once', async t => {
  const { fake, call } = await setup(t); let ended = true;
  t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.pathname.includes('/drive/v3/') && ended) { ended = false; return new Response('{}', { status: 401 }); }
    if (url.searchParams.get('alt') === 'media' && new Headers(init?.headers).get('Range') === 'bytes=8-') return new Response('', { status: 416 });
    return fake.fetcher(input, init);
  });
  assert.equal((await call('/api/files')).status, 200);
  const done = await call('/api/raw/file-a', { headers: { Range: 'bytes=8-' } }); assert.equal(done.status, 416); assert.equal(done.headers.get('Content-Range'), 'bytes */8');
});
test('wrong passwords on file links are limited, and right ones never are', async t => {
  const { call } = await setup(t, { INDEX_PUBLIC: 'false', PROTECT_FILE_LINK: 'true', INDEX_USERS: '[{"username":"ana","password":"right"}]' });
  const ask = async (password: string, ip = '203.0.113.77') => (await call('/api/raw/file-a', { headers: { Authorization: 'Basic ' + btoa('ana:' + password), 'CF-Connecting-IP': ip } })).status;
  for (let i = 0; i < 12; i++) assert.equal(await ask('right', '203.0.113.76'), 200);
  for (let i = 0; i < 10; i++) assert.equal(await ask('wrong' + i), 401);
  assert.equal(await ask('wrong again'), 429);
});
test('search across drives survives one that is gone', async t => {
  const { fake, call } = await setup(t, { SEARCH_ALL_DRIVES: 'true', DRIVES: JSON.stringify([{ id: 'gone', name: 'Gone' }, { id: 'folder-a', name: 'Projects' }]) });
  void fake; const body = await (await call('/api/search?scope=all&q=notes')).json() as { files: DriveFile[]; incomplete?: boolean };
  assert.deepEqual([body.files.map(f => f.name), body.incomplete], [['notes.md'], true]);
});
test('a missing build file is not answered with the app, and guest pages stay out of search engines', async t => {
  const { fake, call } = await setup(t);
  fake.env.ASSETS = { fetch: async (request: Request) => new URL(request.url).pathname === '/' ? new Response('app', { headers: { 'Content-Type': 'text/html' } }) : new Response('', { status: 404 }) } as unknown as Fetcher;
  assert.equal((await call('/assets/old-123.js')).status, 404); assert.equal((await call('/nothing', { method: 'POST' })).status, 404);
  const guest = await call('/s/abc'); assert.equal(await guest.text(), 'app'); assert.equal(guest.headers.get('X-Robots-Tag'), 'noindex');
});
test('the version is the same everywhere', async t => {
  const { readFileSync } = await import('node:fs'), { version } = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string }, { call } = await setup(t);
  assert.equal((await (await call('/api/config')).json() as { version: string }).version, version);
  assert.equal(JSON.parse(readFileSync('generator/package.json', 'utf8')).version, version); assert.equal(JSON.parse(readFileSync('package-lock.json', 'utf8')).packages[''].version, version);
  assert.ok(readFileSync('README.md', 'utf8').includes(version));
});

test('a broken download continues only while the file is the same, and every part costs one request', async t => {
  const fake = fakeDrive(); t.mock.method(globalThis, 'fetch', fake.fetcher);
  const file = fake.files.find(f => f.id === 'file-a')!; file.md5Checksum = 'aaa';
  const get = (headers: Record<string, string>) => app.request('https://index.test/0:/Projects/notes.md', { headers }, fake.env), sent = () => new Headers(fake.calls.at(-1)!.init.headers).get('Range');
  const first = await get({ Range: 'bytes=0-7' }); assert.equal(first.headers.get('ETag'), '"aaa"'); assert.equal(first.headers.get('Accept-Ranges'), 'bytes');
  let before = fake.calls.length; await get({ Range: 'bytes=4-' }); assert.equal(fake.calls.length - before, 1);
  assert.equal((await get({ Range: 'bytes=4-', 'If-Range': '"aaa"' })).status, 206); assert.equal(sent(), 'bytes=4-');
  before = fake.calls.length; assert.equal((await get({ 'If-None-Match': 'W/"aaa"' })).status, 304); assert.equal(fake.calls.length, before);
  file.md5Checksum = 'bbb'; const whole = await get({ Range: 'bytes=4-', 'If-Range': '"aaa"' });
  assert.equal(whole.status, 200); assert.equal(sent(), null); assert.notEqual(whole.headers.get('ETag'), '"aaa"');
});
test('an upload keeps known folders, shows in lists at once, and says when Drive is full or busy', async t => {
  const fake = fakeDrive(); let refuse = '';
  t.mock.method(globalThis, 'fetch', (async (input, init) => refuse && String(input).includes('/upload/') ? Response.json({ error: { errors: [{ reason: refuse }] } }, { status: 403 }) : fake.fetcher(input, init)) as typeof fetch);
  const headers = { Cookie: `amaterasu_admin=${await signSession(fake.env)}`, 'Content-Type': 'application/json' };
  const start = (name: string) => app.request('https://index.test/api/uploads/session', { method: 'POST', headers, body: JSON.stringify({ name, size: 0, path: '/Projects/' }) }, fake.env);
  const names = async () => ((await (await app.request('https://index.test/api/files?path=/Projects/', { headers }, fake.env)).json()) as { files: { name: string }[] }).files.map(f => f.name);
  assert.ok(!(await names()).includes('new.txt'));
  const { token } = await (await start('new.txt')).json() as { token: string };
  assert.equal((await app.request('https://index.test/api/uploads/chunk', { method: 'PUT', headers: { Cookie: headers.Cookie, 'X-Upload-Token': token, 'Content-Length': '0', 'Content-Range': 'bytes */0' } }, fake.env)).status, 201);
  assert.ok((await names()).includes('new.txt'));
  const before = fake.calls.length; await start('next.txt'); assert.equal(fake.calls.length - before, 2, 'one name check and one new session');
  refuse = 'storageQuotaExceeded'; assert.equal((await start('full.txt')).status, 507);
  refuse = 'userRateLimitExceeded'; assert.equal((await start('busy.txt')).status, 503);
  refuse = 'insufficientFilePermissions'; assert.equal((await start('no.txt')).status, 403);
});
