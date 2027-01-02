// Share links: one file or folder, with an end date and an optional password. There is no database, so the whole
// link is sealed inside its own address. Changing the admin password therefore ends every link at once; a single
// link can't be cancelled early, except by moving its item out of the index or to trash.
import { Hono } from 'hono';
import type { Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { getCookie, setCookie } from 'hono/cookie';
import type { AppEnv, DriveFile, Env } from '../types';
import { FOLDER_MIME, type SharedItem, type SharedListing } from '../../shared/types';
import { base64url, requireAdmin, safeEqual, throttle } from '../middleware/auth';
import { readJson, validId } from '../services/drive-client';
import { protectingFolder } from '../services/folder-passwords';
import { seal, unseal } from '../services/seal';
import { settings } from '../settings';
import { record } from '../services/activity';
import { streamFile } from './media';

interface Share { id: string; expires: number; password?: string }
const YEAR = 366 * 86400_000;
const share = new Hono<AppEnv>();
// Adding or renaming a drive must not break links people already have, so the drive list stays out of the key.
const keyed = (env: Env): Env => ({ ...env, DRIVE_ID: '', DRIVES: '' });
const purpose = (env: Env) => 'amaterasu-share\0' + (env.ADMIN_PASSWORD || '');

share.post('/', requireAdmin, async c => {
  const body = await readJson<{ id?: unknown; expires?: unknown; password?: unknown }>(c.req.raw);
  const { file } = await c.get('drive').locate(validId(body.id)), expires = Number(body.expires);
  if (!Number.isFinite(expires) || expires <= Date.now() || expires > Date.now() + YEAR) throw new HTTPException(400, { message: 'Choose an end date within the next year.' });
  if (body.password !== undefined && (typeof body.password !== 'string' || body.password.length > 200)) throw new HTTPException(400, { message: 'Use a password of up to 200 characters.' });
  const token = await seal(keyed(c.env), purpose(c.env), { id: file.id, expires, ...(body.password ? { password: body.password as string } : {}) } satisfies Share);
  record(c, 'guest-link', [file], expires + (body.password ? ' password' : '')); return c.json({ token, expires }, 201);
});

async function open(c: Context<AppEnv>) {
  const token = c.req.param('token') || '';
  const link = await (token.length > 2000 ? Promise.reject() : unseal<Share>(keyed(c.env), purpose(c.env), token)).catch(() => { throw new HTTPException(404, { message: 'This guest link is not valid. Ask for a new one.' }); });
  if (link.expires <= Date.now()) throw new HTTPException(410, { message: 'This guest link has ended. Ask for a new one.' });
  const id = base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token)))), cookie = 'amaterasu_share_' + id.slice(0, 16);
  const unlocked = !link.password || await unseal<string>(keyed(c.env), 'amaterasu-share-open', getCookie(c, cookie) || '').then(opened => opened === id, () => false);
  return { link, id, cookie, unlocked };
}
/** The shared item, or something inside it. Nothing else in the index can be reached through the link. */
async function inside(c: Context<AppEnv>, id?: string) {
  const { link, unlocked } = await open(c);
  if (!unlocked) throw new HTTPException(401, { message: 'This link needs a password.', cause: { passwordRequired: true } });
  const found = await c.get('drive').locate(validId(id || link.id)), chain = [...found.ancestors, found.file.id], at = chain.indexOf(link.id);
  if (at < 0) throw new HTTPException(404, { message: 'This item is not part of the guest link.' });
  const client = c.get('drive').forDrive(found.drive), folders = chain.slice(at, found.file.mimeType === FOLDER_MIME ? undefined : -1);
  // An administrator chose to share the item itself. A folder further in with its own password stays closed.
  if (await protectingFolder(client, folders.slice(1))) throw new HTTPException(403, { message: 'This folder has its own password, so it is not part of the guest link.' });
  return { client, file: found.file, folders, expires: link.expires };
}
const visible = ({ id, name, mimeType, size, modifiedTime, capabilities }: DriveFile): DriveFile => ({ id, name, mimeType, size, modifiedTime, capabilities: { canDownload: capabilities?.canDownload } });

share.get('/:token', async c => {
  const { link, unlocked } = await open(c);
  if (!unlocked) return c.json({ locked: true, expires: link.expires } satisfies SharedItem);
  return c.json({ locked: false, expires: link.expires, file: visible((await inside(c)).file) } satisfies SharedItem);
});
share.post('/:token/unlock', async c => {
  const { link, id, cookie } = await open(c), body = await readJson<{ password?: unknown }>(c.req.raw);
  if (link.password) {
    await throttle(c);
    if (!await safeEqual(typeof body.password === 'string' ? body.password : '', link.password)) { record(c, 'sign-in-failed', [{}], 'Guest link'); throw new HTTPException(401, { message: 'That password is not correct.' }); }
    setCookie(c, cookie, await seal(keyed(c.env), 'amaterasu-share-open', id), { path: '/api/share/', httpOnly: true, secure: true, sameSite: 'Lax', maxAge: settings(c.env).sessionSeconds });
  }
  return c.json({ unlocked: true });
});
share.get('/:token/files', async c => {
  const { client, file, folders } = await inside(c, c.req.query('id')), pageToken = c.req.query('pageToken') || '';
  if (file.mimeType !== FOLDER_MIME) throw new HTTPException(400, { message: 'This item is not a folder.' });
  const page = await client.cache.remember(`share:${file.id}:${pageToken}`, () => client.list([file.id], '', pageToken, 'folder,name', settings(c.env).pageSize));
  const breadcrumbs = await Promise.all(folders.map(async id => ({ id, name: (await client.file(id)).name })));
  return c.json({ files: page.files.map(visible), nextPageToken: page.nextPageToken, breadcrumbs } satisfies SharedListing);
});
share.get('/:token/raw/:id', async c => {
  const { client, file } = await inside(c, c.req.param('id'));
  return streamFile(c, client, file, { download: c.req.query('download') === '1', fmt: c.req.query('fmt'), via: 'guest' });
});
export default share;
