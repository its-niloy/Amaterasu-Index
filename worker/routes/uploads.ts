import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { Context } from 'hono';
import type { AppEnv, Env } from '../types';
import { requireAdmin } from '../middleware/auth';
import { seal, unseal } from '../services/seal';
import { cleanName, rateLimited, readJson } from '../services/drive-client';
import { forgetToken } from '../services/oauth';
import { openSource, sourceName } from '../services/link-source';
import { settings } from '../settings';
import { record } from '../services/activity';
import { START_CHUNK, MAX_CHUNK, CHUNK_UNIT, type DriveFile } from '../../shared/types';
const uploads = new Hono<AppEnv>();
uploads.use('*', requireAdmin);
interface SealedSession { url: string; total: number; parent: string; expires: number }
const SEAL = 'amaterasu-upload';
async function open(env: Env, token: string | undefined): Promise<SealedSession> {
  try {
    if (!token || token.length > 8192) throw new Error();
    const session = await unseal<SealedSession>(env, SEAL, token);
    const url = new URL(session.url);
    if (session.expires <= Date.now() || url.origin !== 'https://www.googleapis.com' || !url.pathname.startsWith('/upload/drive/v3/files')) throw new Error();
    return session;
  } catch { throw new HTTPException(410, { message: 'This upload session expired. Start the upload again.' }); }
}
/** Why Google turned an upload down. The browser tries again after a 502 or 503, and stops at anything else. */
async function refusal(response: Response, refused: string) {
  const text = response.status === 403 ? await response.text() : (await response.body?.cancel(), '');
  if (/storageQuotaExceeded|teamDriveFileLimitExceeded/i.test(text)) return new HTTPException(507, { message: 'Google Drive is full. Free some space, then resume this upload.' });
  if (response.status === 429 || rateLimited(text)) return new HTTPException(503, { message: 'Google Drive is limiting requests.' });
  return new HTTPException(response.status === 403 ? 403 : 502, { message: response.status === 403 ? refused : 'Google Drive did not answer properly.' });
}
interface NewUpload { name?: unknown; size?: unknown; type?: unknown; path?: unknown; folderId?: unknown }
uploads.post('/session', async c => { await c.get('drive').writable(); return c.json(await start(c, await readJson<NewUpload>(c.req.raw))); });
/** Opens a resumable upload in Drive and returns it sealed. */
async function start(c: Context<AppEnv>, body: NewUpload) {
  const client = c.get('drive');
  const name = cleanName(body.name), size = body.size;
  if (typeof size !== 'number' || !Number.isSafeInteger(size) || size < 0 || size > 5 * 1024 ** 4) throw new HTTPException(400, { message: 'Provide the exact file size, up to 5 TiB.' });
  const type = typeof body.type === 'string' && /^[!-~]{1,200}$/.test(body.type) ? body.type : 'application/octet-stream';
  const { folder } = await client.folderAt(body.path, body.folderId); await client.collision(folder.id, name);
  const token = await client.token(); client.count();
  const url = new URL('https://www.googleapis.com/upload/drive/v3/files'); url.search = new URLSearchParams({ uploadType: 'resumable', supportsAllDrives: 'true', fields: 'id,name,size,mimeType,parents' }).toString();
  const response = await fetch(url, { method: 'POST', headers: { Authorization: `Bearer ${token.accessToken}`, 'Content-Type': 'application/json', 'X-Upload-Content-Type': type, 'X-Upload-Content-Length': String(size) }, body: JSON.stringify({ name, mimeType: type, parents: [folder.id] }), signal: AbortSignal.timeout(20_000) });
  if (response.status === 401) forgetToken(c.env);
  if (!response.ok) throw await refusal(response, 'Google Drive could not start this upload. Check write scope and folder permissions.');
  await response.body?.cancel();
  const location = response.headers.get('Location');
  if (!location || new URL(location).origin !== 'https://www.googleapis.com') throw new HTTPException(502, { message: 'Drive did not return a valid upload session.' });
  return { token: await seal(c.env, SEAL, { url: location, total: size, parent: folder.id, expires: Date.now() + 7 * 86400_000 } satisfies SealedSession), total: size, chunkSize: START_CHUNK, maxChunk: MAX_CHUNK };
}

// ── Upload from a link ───────────────────────────────────────────────────────
// The browser asks for one part at a time, and the Worker passes that part from the website straight to Drive.
interface SealedSource { url: string; total: number; etag: string; whole: boolean; expires: number }
const SOURCE = 'amaterasu-upload-source';
const ownHosts = (c: Context<AppEnv>) => [new URL(c.req.url).hostname, ...[settings(c.env).downloadOrigin].filter(Boolean).map(origin => new URL(origin).hostname)];
uploads.post('/link', async c => {
  await c.get('drive').writable();
  const body = await readJson<{ url?: unknown; path?: unknown; folderId?: unknown }>(c.req.raw);
  const { response, url } = await openSource(body.url, ownHosts(c), { Range: 'bytes=0-0' }, AbortSignal.timeout(20_000));
  await response.body?.cancel();
  if (response.status !== 200 && response.status !== 206) throw new HTTPException(400, { message: `That website refused the link (HTTP ${response.status}).` });
  const type = (response.headers.get('Content-Type') || '').split(';')[0].trim();
  if (type === 'text/html') throw new HTTPException(400, { message: 'That link opens a web page, not a file. Copy the address of the download itself.' });
  // A packed response reports its packed size, which would not match the bytes that arrive.
  const packed = !/^(identity)?$/.test(response.headers.get('Content-Encoding') || ''), whole = response.status === 200;
  const size = Number((whole ? /^(\d+)$/ : /\/(\d+)$/).exec(response.headers.get(whole ? 'Content-Length' : 'Content-Range') || '')?.[1] || 0);
  if (packed || !size) throw new HTTPException(400, { message: 'That website doesn’t say how big the file is, so it can’t be uploaded from a link.' });
  if (whole && size > MAX_CHUNK) throw new HTTPException(400, { message: 'That website can’t send a file this large in parts. Download it, then upload it from your device.' });
  const name = sourceName(response, url), etag = response.headers.get('ETag') || '';
  const session = await start(c, { name, size, type, path: body.path, folderId: body.folderId });
  // The address as it was given: a redirect often leads to an address that stops working within minutes.
  const source = await seal(c.env, SOURCE, { url: body.url as string, total: size, etag: etag.startsWith('W/') ? '' : etag, whole, expires: Date.now() + 7 * 86400_000 } satisfies SealedSource);
  return c.json({ ...session, source, whole, name });
});
uploads.put('/link/chunk', async c => {
  await c.get('drive').writable();
  const session = await open(c.env, c.req.header('X-Upload-Token'));
  const source = await unseal<SealedSource>(c.env, SOURCE, c.req.header('X-Upload-Source') || '').catch(() => null);
  if (!source || source.expires <= Date.now() || source.total !== session.total) throw new HTTPException(410, { message: 'This upload expired. Add the link again.' });
  const range = c.req.header('Content-Range') || '', [from, to] = chunkRange(range, session.total), bytes = to - from + 1;
  if (source.whole && bytes !== source.total) throw new HTTPException(409, { message: 'That website can only send the whole file at once. Cancel this upload and add the link again.' });
  const { response } = await openSource(source.url, ownHosts(c), source.whole ? {} : { Range: `bytes=${from}-${to}`, ...(source.etag ? { 'If-Range': source.etag } : {}) });
  const exact = source.whole ? response.status === 200 && Number(response.headers.get('Content-Length')) === bytes : response.status === 206 && response.headers.get('Content-Range') === `bytes ${from}-${to}/${source.total}`;
  if (!exact || !response.body) {
    await response.body?.cancel();
    if (response.status >= 400) throw new HTTPException(502, { message: `That website stopped sending the file (HTTP ${response.status}).` });
    throw new HTTPException(409, { message: 'The file at that link has changed. Cancel this upload and add the link again.' });
  }
  // Drive needs an exact length, and this stream fails instead of storing a file that came up short.
  const stream = typeof FixedLengthStream === 'undefined' ? response.body : response.body.pipeThrough(new FixedLengthStream(bytes));
  return relay(c, await fetch(session.url, { method: 'PUT', headers: { 'Content-Length': String(bytes), 'Content-Range': range, 'Content-Type': 'application/octet-stream' }, body: stream, redirect: 'manual' }), session, 'link');
});
/** Checks a part's Content-Range against the upload, and returns its first and last byte. */
function chunkRange(range: string, size: number, length?: number) {
  const match = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(range);
  if (!match) throw new HTTPException(400, { message: 'Provide a valid Content-Range.' });
  const [start, end, total] = match.slice(1).map(Number), bytes = end - start + 1;
  if (bytes > MAX_CHUNK) throw new HTTPException(413, { message: 'Chunks cannot exceed 95 MiB.' });
  if (![start, end, total].every(Number.isSafeInteger) || total !== size || end < start || end >= total || (length !== undefined && bytes !== length) || start % CHUNK_UNIT !== 0 || (end + 1 < total && bytes % CHUNK_UNIT !== 0)) throw new HTTPException(400, { message: 'The chunk range or 256 KiB alignment is invalid.' });
  return [start, end];
}
async function relay(c: Context<AppEnv>, response: Response, session: SealedSession, detail = '') {
  if (response.status === 308) {
    const range = response.headers.get('Range'), match = /^bytes=0-(\d+)$/.exec(range || '');
    await response.body?.cancel();
    return new Response(JSON.stringify({ done: false, committed: match ? Number(match[1]) + 1 : 0 }), { status: 308, headers: { 'Content-Type': 'application/json', ...(range ? { Range: range } : {}) } });
  }
  if (response.status === 200 || response.status === 201) {
    c.get('drive').added(); const file = await response.json() as DriveFile; record(c, 'upload', [file], detail);
    return Response.json({ done: true, committed: session.total, file }, { status: response.status });
  }
  if ([404, 410, 499].includes(response.status)) { await response.body?.cancel(); throw new HTTPException(410, { message: 'The upload session expired or was cancelled. Start it again.' }); }
  throw await refusal(response, 'Google Drive refused this upload. Check that the folder still allows adding files.');
}
uploads.put('/chunk', async c => {
  if (c.env.DRIVE_SCOPE !== 'drive') throw new HTTPException(403, { message: 'This index is read only. Upload chunks are disabled.' });
  const session = await open(c.env, c.req.header('X-Upload-Token'));
  const range = c.req.header('Content-Range') || '', length = c.req.header('Content-Length');
  const empty = session.total === 0 && range === 'bytes */0';
  if (length === undefined || !/^\d+$/.test(length)) throw new HTTPException(411, { message: 'A precise Content-Length is required.' });
  const bytes = Number(length);
  if (bytes > MAX_CHUNK) throw new HTTPException(413, { message: 'Chunks cannot exceed 95 MiB.' });
  if (!empty) chunkRange(range, session.total, bytes);
  else if (bytes !== 0) throw new HTTPException(400, { message: 'An empty file cannot have chunk bytes.' });
  // No OAuth call, metadata lookup, buffering or retry: the session authorizes this single streaming subrequest.
  const response = await fetch(session.url, { method: 'PUT', headers: { 'Content-Length': length, 'Content-Range': range, 'Content-Type': 'application/octet-stream' }, body: c.req.raw.body, redirect: 'manual' });
  return relay(c, response, session);
});
uploads.get('/status', async c => {
  const session = await open(c.env, c.req.header('X-Upload-Token'));
  const response = await fetch(session.url, { method: 'PUT', headers: { 'Content-Length': '0', 'Content-Range': `bytes */${session.total}` }, redirect: 'manual', signal: AbortSignal.timeout(20_000) });
  return relay(c, response, session);
});
uploads.delete('/session', async c => {
  const session = await open(c.env, c.req.header('X-Upload-Token'));
  const response = await fetch(session.url, { method: 'DELETE', signal: AbortSignal.timeout(15_000) });
  if (!response.ok && ![404, 410, 499].includes(response.status)) throw new HTTPException(502, { message: 'Drive could not confirm cancellation. Retry; otherwise the partial session expires in seven days.' });
  await response.body?.cancel(); return c.json({ cancelled: true });
});
export default uploads;
