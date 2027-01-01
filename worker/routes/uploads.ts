import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { AppEnv, Env } from '../types';
import { requireAdmin } from '../middleware/auth';
import { seal, unseal } from '../services/seal';
import { cleanName, readJson } from '../services/drive-client';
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
uploads.post('/session', async c => {
  const client = c.get('drive'); await client.writable();
  const body = await readJson<{ name?: unknown; size?: unknown; type?: unknown; path?: unknown; folderId?: unknown }>(c.req.raw);
  const name = cleanName(body.name), size = body.size;
  if (typeof size !== 'number' || !Number.isSafeInteger(size) || size < 0 || size > 5 * 1024 ** 4) throw new HTTPException(400, { message: 'Provide the exact file size, up to 5 TiB.' });
  const type = typeof body.type === 'string' && /^[!-~]{1,200}$/.test(body.type) ? body.type : 'application/octet-stream';
  const { folder } = await client.folderAt(body.path, body.folderId); await client.collision(folder.id, name);
  const token = await client.token(); client.count();
  const url = new URL('https://www.googleapis.com/upload/drive/v3/files'); url.search = new URLSearchParams({ uploadType: 'resumable', supportsAllDrives: 'true', fields: 'id,name,size,mimeType,parents' }).toString();
  const response = await fetch(url, { method: 'POST', headers: { Authorization: `Bearer ${token.accessToken}`, 'Content-Type': 'application/json', 'X-Upload-Content-Type': type, 'X-Upload-Content-Length': String(size) }, body: JSON.stringify({ name, mimeType: type, parents: [folder.id] }), signal: AbortSignal.timeout(20_000) });
  if (!response.ok) throw new HTTPException(response.status === 403 ? 403 : 502, { message: 'Google Drive could not start this upload. Check write scope and folder permissions.' });
  const location = response.headers.get('Location');
  if (!location || new URL(location).origin !== 'https://www.googleapis.com') throw new HTTPException(502, { message: 'Drive did not return a valid upload session.' });
  return c.json({ token: await seal(c.env, SEAL, { url: location, total: size, parent: folder.id, expires: Date.now() + 7 * 86400_000 } satisfies SealedSession), total: size, chunkSize: START_CHUNK, maxChunk: MAX_CHUNK });
});
async function relay(response: Response, session: SealedSession, invalidate: () => void) {
  if (response.status === 308) {
    const range = response.headers.get('Range'), match = /^bytes=0-(\d+)$/.exec(range || '');
    await response.body?.cancel();
    return new Response(JSON.stringify({ done: false, committed: match ? Number(match[1]) + 1 : 0 }), { status: 308, headers: { 'Content-Type': 'application/json', ...(range ? { Range: range } : {}) } });
  }
  if (response.status === 200 || response.status === 201) {
    invalidate(); const file = await response.json() as DriveFile;
    return Response.json({ done: true, committed: session.total, file }, { status: response.status });
  }
  await response.body?.cancel();
  if ([404, 410, 499].includes(response.status)) throw new HTTPException(410, { message: 'The upload session expired or was cancelled. Start it again.' });
  throw new HTTPException(response.status === 429 || response.status === 403 ? 503 : 502, { message: 'Drive could not accept this chunk. Check upload status and retry.' });
}
uploads.put('/chunk', async c => {
  if (c.env.DRIVE_SCOPE !== 'drive') throw new HTTPException(403, { message: 'This index is read only. Upload chunks are disabled.' });
  const session = await open(c.env, c.req.header('X-Upload-Token'));
  const range = c.req.header('Content-Range') || '', length = c.req.header('Content-Length');
  const match = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(range);
  const empty = session.total === 0 && range === 'bytes */0';
  if (length === undefined || !/^\d+$/.test(length)) throw new HTTPException(411, { message: 'A precise Content-Length is required.' });
  const bytes = Number(length);
  if (bytes > MAX_CHUNK) throw new HTTPException(413, { message: 'Chunks cannot exceed 95 MiB.' });
  if (!empty) {
    if (!match) throw new HTTPException(400, { message: 'Provide a valid Content-Range.' });
    const [start, end, total] = match.slice(1).map(Number);
    if (![start, end, total].every(Number.isSafeInteger) || total !== session.total || end < start || end >= total || end - start + 1 !== bytes || start % CHUNK_UNIT !== 0 || (end + 1 < total && bytes % CHUNK_UNIT !== 0)) throw new HTTPException(400, { message: 'The chunk range or 256 KiB alignment is invalid.' });
  } else if (bytes !== 0) throw new HTTPException(400, { message: 'An empty file cannot have chunk bytes.' });
  // No OAuth call, metadata lookup, buffering or retry: the session authorizes this single streaming subrequest.
  const response = await fetch(session.url, { method: 'PUT', headers: { 'Content-Length': length, 'Content-Range': range, 'Content-Type': 'application/octet-stream' }, body: c.req.raw.body, redirect: 'manual' });
  return relay(response, session, () => c.get('drive').invalidateFolder(session.parent));
});
uploads.get('/status', async c => {
  const session = await open(c.env, c.req.header('X-Upload-Token'));
  const response = await fetch(session.url, { method: 'PUT', headers: { 'Content-Length': '0', 'Content-Range': `bytes */${session.total}` }, redirect: 'manual' });
  return relay(response, session, () => c.get('drive').invalidateFolder(session.parent));
});
uploads.delete('/session', async c => {
  const session = await open(c.env, c.req.header('X-Upload-Token'));
  const response = await fetch(session.url, { method: 'DELETE', signal: AbortSignal.timeout(15_000) });
  if (!response.ok && ![404, 410, 499].includes(response.status)) throw new HTTPException(502, { message: 'Drive could not confirm cancellation. Retry; otherwise the partial session expires in seven days.' });
  await response.body?.cancel(); return c.json({ cancelled: true });
});
export default uploads;
