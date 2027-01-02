import { test } from 'node:test';
import assert from 'node:assert/strict';
import app from '../worker/index';
import { signSession } from '../worker/middleware/auth';
import { checkSource, sourceName } from '../worker/services/link-source';
import { searchFilters } from '../worker/routes/drive';
import { fakeDrive } from './fake-drive';
import { selectRange } from '../ui/src/lib/selection';
import { FOLDER_MIME, type DriveFile } from '../shared/types';

const SITE = 'https://index.test', SHORTCUT = 'application/vnd.google-apps.shortcut';
type Fake = ReturnType<typeof fakeDrive>;
const admin = async (fake: Fake) => ({ Cookie: `amaterasu_admin=${await signSession(fake.env)}`, 'Content-Type': 'application/json' });
const post = (body: unknown, headers: Record<string, string> = { 'Content-Type': 'application/json' }, method = 'POST') => ({ method, headers, body: JSON.stringify(body) });
const names = (data: any) => data.files.map((f: DriveFile) => f.name);

test('modifier selection uses the visible order and keeps its range anchor', () => {
  const order = ['a', 'b', 'c', 'd'];
  const modifiers = { ctrlKey: false, metaKey: false, shiftKey: false };
  assert.deepEqual(selectRange(['a', 'c'], order, 'c', 'c', { ...modifiers, ctrlKey: true }), ['a']);
  assert.deepEqual(selectRange(['c'], order, 'c', 'a', { ...modifiers, shiftKey: true }), ['a', 'b', 'c']);
  assert.deepEqual(selectRange(['d'], order, 'a', 'b', { ...modifiers, shiftKey: true, ctrlKey: true }), ['d', 'a', 'b']);
  assert.deepEqual(selectRange(['d'], order, 'hidden', 'b', { ...modifiers, shiftKey: true }), ['b']);
});

test('keyboard deletion is admin-only and checks each live item against the index', async t => {
  const fake = fakeDrive();
  t.mock.method(globalThis, 'fetch', fake.fetcher);
  fake.files.push(
    { id: 'gone', name: 'Already in Trash', mimeType: 'text/plain', parents: ['folder-a'], trashed: true },
    { id: 'kept', name: 'Cannot delete', mimeType: 'text/plain', parents: ['folder-a'], capabilities: { canDelete: false } },
  );
  const headers = await admin(fake);
  const remove = (route: string, ids: string[], auth?: typeof headers) =>
    app.request(SITE + '/api/manage/' + route, post({ path: '', ids }, auth), fake.env);
  assert.equal((await remove('erase-live', ['file-a'])).status, 401);
  assert.equal((await remove('trash', ['file-a'], headers)).status, 200);
  assert.equal(fake.files.find(file => file.id === 'file-a')?.appProperties?.amaterasuTrashed, '1');
  assert.equal((await remove('restore', ['file-a'], headers)).status, 200);
  const response = await remove('erase-live', ['file-a', 'outside', 'root-id', 'gone', 'kept'], headers);
  assert.equal(response.status, 207);
  assert.deepEqual(fake.calls.filter(call => call.init.method === 'DELETE').map(call => call.url.pathname), ['/drive/v3/files/file-a']);
});

test('a shortcut shows its target only when the target is inside the index, and managing it leaves the target alone', async t => {
  const fake = fakeDrive(); t.mock.method(globalThis, 'fetch', fake.fetcher);
  const link = (id: string, name: string, targetId: string) => fake.files.push({ id, name, mimeType: SHORTCUT, parents: ['root-id'], shortcutDetails: { targetId } });
  link('s-file', 'My notes', 'file-a'); link('s-folder', 'Work', 'folder-a'); link('s-out', 'Leak', 'outside'); link('s-gone', 'Gone', 'missing');
  const list = await (await app.request(SITE + '/api/files?path=/&sizes=true', {}, fake.env)).json() as any;
  assert.deepEqual(names(list), ['Projects', 'My notes', 'Work']);
  const notes = list.files[1];
  assert.deepEqual([notes.id, notes.targetId, notes.path, notes.mimeType, notes.size], ['s-file', 'file-a', '/Projects/notes.md', 'text/markdown', '8']);
  assert.equal(list.totalSize, 8, 'a shortcut takes no space of its own');
  assert.ok(!JSON.stringify(list).includes('Leak') && !JSON.stringify(list).includes('outside'));
  assert.equal(await (await app.request(SITE + '/api/raw/s-file', {}, fake.env)).text(), 'content!');
  assert.match(fake.calls.at(-1)!.url.pathname, /file-a$/);
  assert.equal((await app.request(SITE + '/api/raw/s-out', {}, fake.env)).status, 404);
  const trashed = await app.request(SITE + '/api/manage/trash', post({ path: '/', ids: ['s-file'] }, await admin(fake)), fake.env);
  assert.equal(trashed.status, 200);
  assert.ok(fake.files.find(f => f.id === 's-file')!.trashed); assert.ok(!fake.files.find(f => f.id === 'file-a')!.trashed);
});
test('a folder full of shortcuts stays in the request budget and says how many were not checked', async t => {
  const fake = fakeDrive(); t.mock.method(globalThis, 'fetch', fake.fetcher);
  for (let i = 0; i < 80; i++) fake.files.push({ id: 't' + i, name: 't' + i, mimeType: 'text/plain', parents: ['folder-a'] }, { id: 's' + i, name: 's' + i, mimeType: SHORTCUT, parents: ['root-id'], shortcutDetails: { targetId: 't' + i } });
  const read = async () => await (await app.request(SITE + '/api/files?path=/', {}, fake.env)).json() as any;
  const first = await read(); assert.ok(first.uncheckedShortcuts > 0); assert.ok(fake.calls.length < 50);
  await read(); await read(); const last = await read();
  assert.equal(last.uncheckedShortcuts, undefined); assert.equal(last.files.length, 81);
});

test('restore undoes trash in the same folder only', async t => {
  const fake = fakeDrive(); t.mock.method(globalThis, 'fetch', fake.fetcher);
  const headers = await admin(fake), call = (route: string, body: object, h = headers) => app.request(SITE + '/api/manage/' + route, post(body, h), fake.env);
  await call('trash', { path: '/Projects/', ids: ['file-a'] });
  assert.equal(fake.files.find(f => f.id === 'file-a')!.trashed, true);
  assert.equal((await call('restore', { path: '/', ids: ['file-a'] })).status, 207);
  assert.equal((await app.request(SITE + '/api/manage/restore', post({ path: '/Projects/', ids: ['file-a'] }), fake.env)).status, 401);
  assert.equal(fake.files.find(f => f.id === 'file-a')!.trashed, true);
  assert.equal((await call('restore', { path: '/Projects/', ids: ['file-a'] })).status, 200);
  assert.deepEqual(names(await (await app.request(SITE + '/api/files?path=/Projects/', {}, fake.env)).json()), ['notes.md']);
});

test('the trash page lists what was deleted inside this index, and restores only that', async t => {
  const fake = fakeDrive(); t.mock.method(globalThis, 'fetch', fake.fetcher);
  const headers = await admin(fake), item = (id: string, parent: string, extra = {}) => fake.files.push({ id, name: id, mimeType: 'text/plain', parents: [parent], trashed: true, ...extra });
  item('gone', 'folder-a'); item('gone-folder', 'root-id', { mimeType: FOLDER_MIME }); item('inner', 'gone-folder', { explicitlyTrashed: false }); item('foreign', 'outside-root');
  const list = async () => await (await app.request(SITE + '/api/trash', { headers }, fake.env)).json() as any, restore = (ids: string[]) => app.request(SITE + '/api/manage/restore', post({ path: '', ids }, headers), fake.env);
  assert.equal((await app.request(SITE + '/api/trash', {}, fake.env)).status, 401);
  assert.deepEqual((await list()).files.map((f: DriveFile) => [f.name, f.path]), [['gone', '/Projects/'], ['gone-folder', '/']]);
  assert.equal((await restore(['inner', 'foreign'])).status, 207);
  assert.ok(['inner', 'foreign'].every(id => fake.files.find(f => f.id === id)!.trashed));
  assert.equal((await restore(['gone', 'gone-folder'])).status, 200);
  assert.deepEqual(names(await list()), []); assert.equal(fake.files.find(f => f.id === 'gone')!.trashed, false);
});

test('emptying the trash deletes for good only what was trashed through this index', async t => {
  const fake = fakeDrive(); t.mock.method(globalThis, 'fetch', fake.fetcher);
  const item = (id: string, parent: string, extra = {}) => fake.files.push({ id, name: id, mimeType: 'text/plain', parents: [parent], trashed: true, appProperties: { amaterasuTrashed: '1' }, ...extra });
  item('foreign', 'outside-root'); item('elsewhere', 'folder-a', { appProperties: undefined }); item('inner', 'folder-a', { explicitlyTrashed: false }); item('not-mine', 'folder-a', { capabilities: { canDelete: false } });
  fake.files.push({ id: 'gone', name: 'gone', mimeType: 'text/plain', parents: ['folder-a'] }, { id: 'back', name: 'back', mimeType: 'text/plain', parents: ['folder-a'] });
  const ids = ['gone', 'foreign', 'inner', 'not-mine', 'elsewhere', 'file-a', 'folder-a'], erase = (headers?: Record<string, string>, env = fake.env) => app.request(SITE + '/api/manage/erase', post({ path: '', ids }, headers), env), headers = await admin(fake);
  // The mark comes from trashing here, and restoring takes it away again.
  const manage = (route: string, path: string, list: string[]) => app.request(SITE + '/api/manage/' + route, post({ path, ids: list }, headers), fake.env);
  await manage('trash', '/Projects/', ['gone', 'back']); await manage('restore', '', ['back']); assert.ok(!fake.files.find(f => f.id === 'back')!.appProperties!.amaterasuTrashed);
  const list = async (query: string) => (await (await app.request(SITE + '/api/trash' + query, { headers }, fake.env)).json() as any).files.map((f: DriveFile) => [f.id, f.deletedHere, f.appProperties]);
  assert.deepEqual(await list('?here=1'), [['not-mine', true, undefined], ['gone', true, undefined]]);
  assert.deepEqual((await list('')).find((f: any) => f[0] === 'elsewhere'), ['elsewhere', false, undefined]);
  assert.equal((await erase()).status, 401); assert.ok(!fake.calls.some(c => c.init.method === 'DELETE'));
  const { results } = await (await erase(headers)).json() as any;
  assert.deepEqual(results.map((r: any) => r.status || 'deleted'), ['deleted', 404, 409, 403, 409, 409, 409]);
  assert.deepEqual(fake.calls.filter(c => c.init.method === 'DELETE').map(c => c.url.pathname), ['/drive/v3/files/gone']);
  assert.ok(ids.slice(1).every(id => fake.files.some(f => f.id === id)));
});

test('search looks inside documents, filters by date and sorts', async t => {
  const fake = fakeDrive(); t.mock.method(globalThis, 'fetch', fake.fetcher); fake.texts['file-a'] = 'the quarterly budget';
  fake.files.push({ id: 'new', name: 'new plan', mimeType: 'text/plain', parents: ['folder-a'], size: '50', modifiedTime: '2026-06-01T00:00:00Z', createdTime: '2026-01-01T00:00:00Z' }, { id: 'old', name: 'old plan', mimeType: 'text/plain', parents: ['folder-a'], size: '90', modifiedTime: '2024-06-01T00:00:00Z', createdTime: '2026-12-01T00:00:00Z' });
  const search = async (query: string) => { const r = await app.request(SITE + '/api/search?scope=drive&' + query, {}, fake.env); assert.equal(r.status, 200, query); return names(await r.json()); };
  assert.deepEqual(await search('q=budget'), []); assert.deepEqual(await search('q=budget&inside=true&sort=newest'), ['notes.md']);
  assert.deepEqual(await search('q=%22quarterly+budget%22&inside=true'), ['notes.md']);
  assert.deepEqual(await search('q=plan&sort=newest'), ['new plan', 'old plan']); assert.deepEqual(await search('q=plan&sort=largest'), ['old plan', 'new plan']);
  assert.deepEqual(await search('q=plan&after=2026-01-01'), ['new plan']); assert.deepEqual(await search('q=plan+before:2025-01-01'), ['old plan']);
  assert.throws(() => searchFilters('after:yesterday')); assert.throws(() => searchFilters("x after:2026-01-01'"));
  assert.ok(searchFilters("o'neil", '', '', { inside: true }).query.includes("o\\'neil"));
  const recent = names(await (await app.request(SITE + '/api/recent', {}, fake.env)).json());
  assert.deepEqual(recent.slice(0, 2), ['old plan', 'new plan'], 'by when it was added, not changed'); assert.ok(!recent.includes('Projects'));
});

test('share links open one item, end on time, ask for their password and never reach outside', async t => {
  const fake = fakeDrive(); t.mock.method(globalThis, 'fetch', fake.fetcher);
  const env = { ...fake.env, INDEX_PUBLIC: 'false' }, headers = await admin(fake), day = Date.now() + 86400_000;
  fake.files.push({ id: 'deep', name: 'deep', mimeType: FOLDER_MIME, parents: ['folder-a'] }, { id: 'deep-file', name: 'x.txt', mimeType: 'text/plain', parents: ['deep'], size: '8' }, { id: 'beside', name: 'beside.txt', mimeType: 'text/plain', parents: ['root-id'], size: '8' });
  const get = (path: string, h = {}) => app.request(SITE + path, { headers: h }, env), make = async (body: object, h = headers) => app.request(SITE + '/api/share', post(body, h), env);
  assert.equal((await make({ id: 'folder-a', expires: day }, { 'Content-Type': 'application/json' } as any)).status, 401);
  assert.equal((await make({ id: 'outside', expires: day })).status, 404);
  for (const expires of [Date.now() - 1, Date.now() + 400 * 86400_000, 'soon']) assert.equal((await make({ id: 'folder-a', expires })).status, 400);
  const { token } = await (await make({ id: 'folder-a', expires: day })).json() as any, base = '/api/share/' + token;
  assert.equal((await get('/api/files?path=/')).status, 401, 'the index itself stays private');
  assert.equal((await (await get(base)).json() as any).file.name, 'Projects');
  assert.deepEqual(names(await (await get(base + '/files')).json()), ['notes.md', 'deep']);
  const inner = await (await get(base + '/files?id=deep')).json() as any;
  assert.deepEqual(inner.breadcrumbs.map((b: any) => b.name), ['Projects', 'deep']); assert.ok(!('parents' in inner.files[0]));
  assert.equal((await get(base + '/raw/deep-file')).status, 200);
  for (const id of ['beside', 'root-id', 'outside']) { assert.equal((await get(base + '/raw/' + id)).status, 404); assert.equal((await get(base + '/files?id=' + id)).status, 404); }
  const changed = (token.startsWith('A') ? 'B' : 'A') + token.slice(1);
  assert.equal((await get('/api/share/' + changed)).status, 404);
  // A new admin password ends every link; a new drive does not.
  assert.equal((await app.request(SITE + base, {}, { ...env, ADMIN_PASSWORD: 'another' })).status, 404);
  assert.equal((await app.request(SITE + base, {}, { ...env, DRIVES: JSON.stringify([{ id: 'root', name: 'A' }, { id: 'outside-root', name: 'B' }]) })).status, 200);

  const secret = await (await make({ id: 'file-a', expires: day, password: 'open sesame' })).json() as any, locked = '/api/share/' + secret.token;
  assert.ok(!Buffer.from(secret.token, 'base64url').toString('latin1').includes('sesame'));
  const closed = await (await get(locked)).json() as any; assert.equal(closed.locked, true); assert.equal(closed.file, undefined);
  assert.equal((await get(locked + '/raw/file-a')).status, 401);
  assert.equal((await app.request(SITE + locked + '/unlock', post({ password: 'wrong' }), env)).status, 401);
  const opened = await app.request(SITE + locked + '/unlock', post({ password: 'open sesame' }), env), cookie = { Cookie: opened.headers.getSetCookie()[0].split(';')[0] };
  assert.equal((await get(locked + '/raw/file-a', cookie)).status, 200);
  const other = await (await make({ id: 'file-a', expires: day, password: 'second' })).json() as any;
  assert.equal((await get('/api/share/' + other.token + '/raw/file-a', cookie)).status, 401, 'one link’s password opens only that link');
  t.mock.timers.enable({ apis: ['Date'], now: day + 1 });
  assert.equal((await get(base)).status, 410); assert.equal((await get(base + '/raw/deep-file')).status, 410);
});

test('WebDAV lists and streams read-only, needs a sign-in on a private index and limits guesses', async t => {
  const fake = fakeDrive(); t.mock.method(globalThis, 'fetch', fake.fetcher);
  const call = (path: string, method = 'PROPFIND', headers: Record<string, string> = {}, env: any = { ...fake.env, WEBDAV: 'true' }) => app.request(SITE + path, { method, headers }, env);
  assert.equal((await call('/dav/', 'PROPFIND', {}, fake.env)).status, 404);
  fake.files.push({ id: 'amp', name: 'R&B <1>.mp3', mimeType: 'audio/mpeg', parents: ['folder-a'], size: '5', modifiedTime: '2026-06-01T00:00:00Z' }, { id: 'doc', name: 'Doc', mimeType: 'application/vnd.google-apps.document', parents: ['folder-a'] });
  assert.match((await call('/dav', 'OPTIONS')).headers.get('DAV')!, /1/);
  const list = await call('/dav/Projects/', 'PROPFIND', { Depth: '1' }), xml = await list.text();
  assert.equal(list.status, 207); assert.match(xml, /<D:href>\/dav\/Projects\/R%26B%20%3C1%3E\.mp3<\/D:href>/); assert.match(xml, /R&amp;B &lt;1&gt;\.mp3/); assert.match(xml, /getcontentlength>5</); assert.ok(!xml.includes('Doc'));
  assert.equal((await (await call('/dav/Projects', 'PROPFIND', { Depth: '0' })).text()).match(/<D:response>/g)!.length, 1);
  assert.equal(await (await call('/dav/Projects/notes.md', 'GET')).text(), 'content!');
  const head = await call('/dav/Projects/notes.md', 'HEAD'); assert.equal(head.headers.get('Content-Length'), '8'); assert.equal(head.headers.get('Accept-Ranges'), 'bytes');
  for (const method of ['PUT', 'DELETE', 'MKCOL', 'MOVE', 'PROPPATCH', 'POST']) assert.equal((await call('/dav/Projects/notes.md', method)).status, 405);
  assert.equal((await call('/dav/Nowhere/')).status, 404);

  let left = 10; const limiter = { limit: async () => ({ success: left-- > 0 }) };
  const env = { ...fake.env, WEBDAV: 'true', LOGIN_LIMITER: limiter, INDEX_USERS: JSON.stringify([{ username: 'ana', password: 'right-' + fake.env.GOOGLE_CLIENT_ID }]) };
  const as = (user: string, password: string) => ({ Authorization: 'Basic ' + Buffer.from(user + ':' + password).toString('base64') });
  const good = as('ana', 'right-' + fake.env.GOOGLE_CLIENT_ID);
  const asked = await call('/dav/', 'PROPFIND', {}, env); assert.equal(asked.status, 401); assert.match(asked.headers.get('WWW-Authenticate')!, /Basic/);
  for (let i = 0; i < 20; i++) assert.equal((await call('/dav/', 'PROPFIND', good, env)).status, 207);
  assert.equal(left, 9, 'only the first use of a working password counts');
  const answers = []; for (let i = 0; i < 12; i++) answers.push((await call('/dav/', 'PROPFIND', as('ana', 'guess' + i), env)).status);
  assert.deepEqual([...new Set(answers)], [401, 429]);
  assert.equal((await call('/dav/', 'PROPFIND', as('admin', 'test-password'), env)).status, 429, 'a right guess past the limit is not confirmed');
  assert.equal((await call('/dav/', 'PROPFIND', good, env)).status, 207);
  const drives = await (await call('/dav/', 'PROPFIND', {}, { ...fake.env, WEBDAV: 'true', DRIVES: JSON.stringify([{ id: 'root', name: 'Main' }, { id: 'outside-root', name: 'Main' }]) })).text();
  assert.match(drives, /\/dav\/Main\//); assert.match(drives, /\/dav\/Main%20\(1\)\//);
});
test('password guesses are limited even without the Cloudflare rate limit binding', async t => {
  const fake = fakeDrive(); t.mock.method(globalThis, 'fetch', fake.fetcher); const seen = [];
  for (let i = 0; i < 12; i++) seen.push((await app.request(SITE + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.9' }, body: JSON.stringify({ username: 'admin', password: 'x' + i }) }, fake.env)).status);
  assert.equal(seen.filter(s => s === 429).length, 2);
});

test('upload from a link refuses private, odd and own addresses', () => {
  const own = ['index.test'];
  for (const url of ['http://example.com/a', 'ftp://example.com/a', 'https://localhost/a', 'https://printer/a', 'https://127.0.0.1/a', 'https://0x7f.1/a', 'https://2130706433/a', 'https://[::1]/a', 'https://[::ffff:10.0.0.1]/a', 'https://db.internal/a', 'https://router.local./a', 'https://user:pass@example.com/a', 'https://example.com:8443/a', 'https://index.test/a', 'https://INDEX.test./a', 'nonsense', '', null, 'file:///etc/passwd']) assert.throws(() => checkSource(url, own), undefined, String(url));
  assert.equal(checkSource('https://example.com/a%20b.zip#x', own).href, 'https://example.com/a%20b.zip');
  const named = (header: string) => sourceName(new Response('', { headers: header ? { 'Content-Disposition': header } : {} }), new URL('https://example.com/files/last%20part.zip'));
  assert.equal(named(''), 'last part.zip'); assert.equal(named('attachment; filename="a/../b.zip"'), 'a-..-b.zip'); assert.equal(named("attachment; filename=x; filename*=UTF-8''na%C3%AFve.zip"), 'naïve.zip');
});
test('upload from a link copies in parts, rechecks redirects and stops when the file changes', async t => {
  const fake = fakeDrive(), size = 300 * 1024, sent: { url: string; headers: Headers }[] = []; let etag = '"one"';
  t.mock.method(globalThis, 'fetch', async (input: any, init: any = {}) => {
    const url = new URL(String(input?.url || input)); if (!/example\.(com|net)$/.test(url.hostname)) { if (init.body instanceof ReadableStream) await new Response(init.body).arrayBuffer(); return fake.fetcher(input, init); }
    const headers = new Headers(init.headers); sent.push({ url: url.href, headers });
    if (url.pathname === '/go') return new Response(null, { status: 302, headers: { Location: 'https://files.example.net/movie.bin' } });
    if (url.pathname === '/sneaky') return new Response(null, { status: 302, headers: { Location: 'https://169.254.169.254/latest' } });
    if (url.pathname === '/page') return new Response('<p>', { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': '3' } });
    if (url.pathname === '/nosize') return new Response(new ReadableStream({ start(c) { c.close(); } }));
    const match = /bytes=(\d+)-(\d+)/.exec(headers.get('Range') || '');
    if (!match || (headers.has('If-Range') && headers.get('If-Range') !== etag)) return new Response(new Uint8Array(size), { headers: { 'Content-Length': String(size), ETag: etag } });
    return new Response(new Uint8Array(Number(match[2]) - Number(match[1]) + 1), { status: 206, headers: { 'Content-Range': `bytes ${match[1]}-${match[2]}/${size}`, ETag: etag, 'Content-Type': 'application/octet-stream' } });
  });
  const headers = await admin(fake), link = (url: string, h: any = headers) => app.request(SITE + '/api/uploads/link', post({ url, path: '/Projects/' }, h), fake.env);
  assert.equal((await link('https://files.example.com/go', { 'Content-Type': 'application/json' })).status, 401); assert.equal(sent.length, 0);
  for (const path of ['sneaky', 'page', 'nosize']) assert.equal((await link('https://files.example.com/' + path)).status, 400, path);
  assert.ok(!sent.some(s => s.url.includes('169.254')));
  const started = await link('https://files.example.com/go'), job = await started.json() as any;
  assert.equal(started.status, 200, JSON.stringify(job)); assert.deepEqual([job.name, job.total, job.whole], ['movie.bin', size, false]);
  assert.ok(sent.every(s => !s.headers.has('Cookie') && !s.headers.has('Authorization')));
  const part = (from: number, to: number) => app.request(SITE + '/api/uploads/link/chunk', { method: 'PUT', headers: { ...headers, 'X-Upload-Token': job.token, 'X-Upload-Source': job.source, 'Content-Range': `bytes ${from}-${to}/${size}` } }, fake.env);
  assert.equal((await part(0, 99)).status, 400, 'unaligned');
  const first = await part(0, 262143); assert.equal(first.status, 308); assert.equal((await first.json() as any).committed, 262144);
  etag = '"two"'; assert.equal((await part(262144, size - 1)).status, 409); etag = '"one"';
  assert.equal((await part(262144, size - 1)).status, 201);
  assert.ok(fake.files.some(f => f.name === 'movie.bin' && f.parents![0] === 'folder-a' && f.size === String(size)));
});
test('the install manifest carries the index name, even on a private index', async t => {
  const fake = fakeDrive(); t.mock.method(globalThis, 'fetch', fake.fetcher);
  const response = await app.request(SITE + '/api/manifest.webmanifest', {}, { ...fake.env, INDEX_PUBLIC: 'false' });
  assert.equal(response.status, 200); assert.match(response.headers.get('Content-Type')!, /manifest\+json/); assert.equal((await response.json() as any).name, 'Test Index');
});
