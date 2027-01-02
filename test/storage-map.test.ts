import { test } from 'node:test';
import assert from 'node:assert/strict';
import app from '../worker/index';
import { signSession } from '../worker/middleware/auth';
import { seal } from '../worker/services/seal';
import { fakeDrive } from './fake-drive';
import { FOLDER_MIME, type ScanPage } from '../shared/types';
import { Scan, layout, largest, lineage, typeOf, type MapNode } from '../ui/src/lib/storage-map';

async function setup(scope = 'drive') {
  const fake = fakeDrive(); fake.env.DRIVE_SCOPE = scope;
  const headers = { Cookie: `amaterasu_admin=${await signSession(fake.env)}`, 'Content-Type': 'application/json' };
  const call = (body: object, init: RequestInit = { headers }) => app.request('https://index.test/api/scan', { method: 'POST', body: JSON.stringify(body), ...init }, fake.env);
  const read = async (body: object, signal?: AbortSignal) => { signal?.throwIfAborted(); const response = await call(body), data = await response.json() as any; if (!response.ok) throw Object.assign(new Error(data.error), { status: response.status }); return data as ScanPage; };
  return { fake, call, read };
}
const folder = (id: string, parent: string) => ({ id, name: id, mimeType: FOLDER_MIME, parents: [parent] });
const file = (id: string, parent: string, size: number, name = id + '.bin') => ({ id, name, mimeType: 'application/octet-stream', parents: [parent], size: String(size), modifiedTime: '2026-05-01T00:00:00.000Z' });
const find = (root: MapNode, id: string): MapNode | undefined => root.file.id === id ? root : root.kids?.map(k => find(k, id)).find(Boolean);

test('scan steps need an administrator, work on read-only indexes and refuse foreign tokens', async t => {
  const { fake, call, read } = await setup('drive.readonly'); t.mock.method(globalThis, 'fetch', fake.fetcher);
  assert.equal((await call({ path: '/' }, { headers: { 'Content-Type': 'application/json' } })).status, 401);
  const first = await read({ path: '/' });
  assert.deepEqual(first.root, { id: 'root-id', name: 'My Drive', path: '/' });
  assert.deepEqual(first.next.map(c => [c.folders, c.more]), [[1, false]]);
  const token = first.next[0].token;
  assert.deepEqual((await read({ cursors: [token] })).files.map(f => f.id), ['file-a']);
  // Raw folder IDs, altered tokens, upload tokens, other drives and old tokens never reach Drive.
  const sealed = { drive: 0, ids: ['outside-root'], expires: Date.now() + 60_000 }, calls = fake.calls.length;
  for (const bad of ['outside-root', (token.startsWith('A') ? 'B' : 'A') + token.slice(1), await seal(fake.env, 'amaterasu-upload', sealed), await seal(fake.env, 'amaterasu-scan', { ...sealed, drive: 1 }), await seal(fake.env, 'amaterasu-scan', { ...sealed, expires: 1 })]) assert.equal((await call({ cursors: [bad] })).status, 410);
  assert.equal((await call({ cursors: [] })).status, 400); assert.equal((await call({ cursors: [1] })).status, 400);
  assert.equal(fake.calls.length, calls);
});
test('a scan reads every page and folder once, and totals match', async t => {
  const { fake, read } = await setup(); t.mock.method(globalThis, 'fetch', fake.fetcher);
  // 120 folders need three batches; 2,300 files in one folder need three pages; a chain of 12 is read step by step.
  for (let i = 0; i < 120; i++) fake.files.push(folder('wide-' + i, 'root-id'), file('in-wide-' + i, 'wide-' + i, 10));
  for (let i = 0; i < 2300; i++) fake.files.push(file('many-' + i, 'folder-a', 1));
  for (let i = 0; i < 12; i++) fake.files.push(folder('deep-' + i, i ? 'deep-' + (i - 1) : 'root-id'));
  fake.files.push(file('deepest', 'deep-11', 500));
  const scan = new Scan({ path: '/', folderId: '' }, read); await scan.run();
  assert.equal(scan.error, ''); assert.equal(scan.running, false); assert.equal(scan.unread, 0);
  assert.equal(scan.root!.size, 1200 + 2300 + 8 + 500); assert.equal(scan.root!.files, 120 + 2300 + 1 + 1);
  assert.deepEqual(lineage(find(scan.root!, 'deepest')!).length, 14);
  assert.equal(find(scan.root!, 'outside'), undefined);
  // Starting from a subfolder covers only that folder.
  const part = new Scan({ path: '/Projects/', folderId: 'folder-a' }, read); await part.run();
  assert.equal(part.path, '/Projects/'); assert.equal(part.root!.size, 2308);
  // Trash removes the item from every folder above it.
  scan.remove(find(scan.root!, 'deep-3')!);
  assert.equal(scan.root!.size, 3508); assert.equal(find(scan.root!, 'deep-0')!.files, 0); assert.equal(find(scan.root!, 'deepest'), undefined);
});
test('a stopped scan reports unread folders and continues without counting twice', async t => {
  const { fake, read } = await setup(); t.mock.method(globalThis, 'fetch', fake.fetcher);
  for (let i = 0; i < 300; i++) fake.files.push(folder('f-' + i, 'root-id'), file('x-' + i, 'f-' + i, 1));
  let steps = 0;
  const scan = new Scan({ path: '/', folderId: '' }, async (body, signal) => { if (++steps === 3) scan.stop(); return read(body, signal); });
  await scan.run();
  assert.ok(scan.unread > 0); assert.equal(scan.error, ''); assert.ok(scan.root!.files < 301);
  await scan.run();
  assert.equal(scan.unread, 0); assert.equal(scan.root!.files, 301);
});
test('rate limits are retried, and a lasting failure keeps the rest of the scan', async t => {
  const { fake, read } = await setup(); let limited = 3, broken = true;
  for (let i = 0; i < 60; i++) fake.files.push(folder('f-' + i, 'root-id'), file('x-' + i, 'f-' + i, 1));
  t.mock.method(globalThis, 'fetch', async (input: URL, init: RequestInit) => {
    const q = input.searchParams?.get('q') || '';
    if (limited && q) { limited--; return Response.json({ error: { errors: [{ reason: 'userRateLimitExceeded' }] } }, { status: 403 }); }
    if (broken && q.includes("'f-55'")) return Response.json({}, { status: 404 });
    return fake.fetcher(input, init);
  });
  const scan = new Scan({ path: '/', folderId: '' }, read); scan.backoff = 0; await scan.run();
  assert.equal(limited, 0); assert.match(scan.error, /no longer available/); assert.ok(scan.unread > 0 && scan.root!.files >= 49);
  broken = false; await scan.run();
  assert.equal(scan.error, ''); assert.equal(scan.unread, 0); assert.equal(scan.root!.files, 61);
});
test('boxes fill the map in proportion to size and stay inside their folder', () => {
  const make = (id: string, size: number, kids: MapNode[] | null = null): MapNode => { const node: MapNode = { file: { id, name: id, mimeType: kids ? FOLDER_MIME : 'x' }, parent: null, kids, size, files: 1, modified: '', type: id.slice(0, 1) }; kids?.forEach(k => k.parent = node); return node; };
  const inner = make('inner', 60, [make('a1', 40), make('a2', 15), make('b1', 5)]), root = make('root', 100, [make('small', 10), make('empty', 0), inner, make('b2', 30)]);
  const boxes = layout(root, 800, 500), box = (id: string) => boxes.find(b => b.node.file.id === id)!, outer = boxes.filter(b => b.depth === 0);
  assert.equal(box('empty'), undefined);
  for (const b of outer) assert.ok(Math.abs(b.w * b.h - b.node.size * 4000) < 1e-6);
  const parent = box('inner');
  for (const id of ['a1', 'a2', 'b1']) { const b = box(id); assert.ok(b.x >= parent.x && b.y >= parent.y + parent.head && b.x + b.w <= parent.x + parent.w + 1e-6 && b.y + b.h <= parent.y + parent.h + 1e-6); }
  assert.deepEqual(layout(make('none', 0, []), 800, 500), []);
  // Thousands of files smaller than a pixel still fill their folder's area.
  const crowd = layout(make('crowd', 90_000, Array.from({ length: 90_000 }, (_, i) => make('c' + i, 1))), 200, 100), rest = crowd.at(-1)!;
  assert.ok(rest.rest && crowd.reduce((sum, b) => sum + b.w * b.h, 0) > 19_999);
  // A box under a pixel has no drawable outline, and the canvas error would leave every later box unpainted.
  for (let width = 100; width < 400; width++) for (const b of layout(make('mixed', 2000, [make('big', 1900), ...Array.from({ length: 100 }, (_, d) => make('d' + d, 1, Array.from({ length: 20 }, (_, i) => make('t' + i, 0.05))))]), width, 90)) assert.ok(b.w >= 1.5 && b.h >= 1.5, `${b.node.file.id} ${b.w}×${b.h}`);
  assert.deepEqual(largest(root, '', 2).map(n => n.file.id), ['a1', 'b2']); assert.deepEqual(largest(root, 'b').map(n => n.file.id), ['b2', 'b1']);
  assert.deepEqual([['A.MKV', 'video/x'], ['.env', 'text/plain'], ['Plan', 'application/vnd.google-apps.document']].map(([name, mimeType]) => typeOf({ id: 'x', name, mimeType })), ['.mkv', 'No extension', 'Google Docs']);
});
test('undoing a trash puts the item and its totals back', async t => {
  const { fake, read } = await setup(); t.mock.method(globalThis, 'fetch', fake.fetcher);
  fake.files.push(folder('films', 'root-id'), file('one', 'films', 700), file('two', 'films', 300));
  const scan = new Scan({ path: '/', folderId: '' }, read); await scan.run();
  const root = scan.root!, films = find(root, 'films')!, before = [root.size, root.files, root.modified];
  scan.remove(films); assert.equal(root.size, (before[0] as number) - 1000); assert.equal(find(root, 'films'), undefined);
  scan.restore(films, root); scan.restore(films, root);
  assert.deepEqual([root.size, root.files, root.modified], before, 'undone once, even when asked twice'); assert.equal(root.kids!.filter(k => k === films).length, 1);
});
