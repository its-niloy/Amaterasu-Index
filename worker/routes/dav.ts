// Read-only WebDAV at /dav/, so TVs, VLC and Kodi can browse the index like a network folder. Off unless WEBDAV is on.
import type { Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { AppEnv, DriveFile } from '../types';
import { FOLDER_MIME } from '../../shared/types';
import { checkBasic } from '../middleware/auth';
import type { DriveClient } from '../services/drive-client';
import { requireFolderAccess } from '../services/folder-passwords';
import { settings } from '../settings';
import { streamFile } from './media';

const METHODS = 'OPTIONS, GET, HEAD, PROPFIND', FIELDS = 'id,name,mimeType,parents,size,modifiedTime,createdTime,md5Checksum';
const escape = (text: string) => text.replace(/[&<>]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[ch]!);
const folder = (file: Pick<DriveFile, 'mimeType'>) => file.mimeType === FOLDER_MIME;
function entry(href: string, file: Partial<DriveFile> & Pick<DriveFile, 'name' | 'mimeType'>) {
  const when = (value: string | undefined, tag: string, format: (date: Date) => string) => value ? `<D:${tag}>${format(new Date(value))}</D:${tag}>` : '';
  return `<D:response><D:href>${escape(href)}</D:href><D:propstat><D:prop><D:displayname>${escape(file.name)}</D:displayname>` +
    (folder(file) ? '<D:resourcetype><D:collection/></D:resourcetype>' : `<D:resourcetype/><D:getcontentlength>${Number(file.size || 0)}</D:getcontentlength><D:getcontenttype>${escape(file.mimeType)}</D:getcontenttype>` + (file.md5Checksum ? `<D:getetag>"${file.md5Checksum}"</D:getetag>` : '')) +
    when(file.modifiedTime, 'getlastmodified', d => d.toUTCString()) + when(file.createdTime, 'creationdate', d => d.toISOString()) + '</D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>';
}
const multistatus = (entries: string[]) => new Response(`<?xml version="1.0" encoding="utf-8"?>\n<D:multistatus xmlns:D="DAV:">${entries.join('')}</D:multistatus>`, { status: 207, headers: { 'Content-Type': 'application/xml; charset=utf-8', DAV: '1', 'Cache-Control': 'no-store' } });
/** A folder password can't be typed in a WebDAV app, so a locked folder is refused rather than asking for the sign-in again. */
async function allow(c: Context<AppEnv>, client: DriveClient, chain: string[]) {
  try { await requireFolderAccess(c, client, chain); } catch (error) { throw error instanceof HTTPException && error.status === 401 ? new HTTPException(403, { message: 'This folder has a password. Open it in a browser.' }) : error; }
}
/** What a WebDAV app can open. Google Docs have no file size, and apps split a name with a slash in two. */
const openable = (file: DriveFile) => !/[\\/\x00-\x1f\x7f]/.test(file.name) && (folder(file) || !file.mimeType.startsWith('application/vnd.google-apps.'));
async function contents(client: DriveClient, id: string) {
  return client.cache.remember('dav:' + id, async () => {
    const files: DriveFile[] = []; let token = '';
    // shortcut: at most 10,000 items per folder, raise it if someone keeps bigger folders and the 48-call budget allows.
    for (let page = 0; page < 10 && client.remaining() > 4; page++) { const result = await client.list([id], '', token, 'folder,name', 1000, FIELDS); files.push(...result.files.filter(openable)); token = result.nextPageToken || ''; if (!token) break; }
    return files;
  });
}

export async function dav(c: Context<AppEnv>) {
  const s = settings(c.env), method = c.req.method;
  if (!s.webdav) return c.text('WebDAV is turned off on this index.', 404);
  if (method === 'OPTIONS') return new Response(null, { status: 204, headers: { DAV: '1', Allow: METHODS, 'MS-Author-Via': 'DAV' } });
  if (s.privateIndex && !c.get('admin') && !c.get('viewer') && !await checkBasic(c)) return c.text('Sign in with your index account.', 401, { 'WWW-Authenticate': 'Basic realm="Amaterasu Index", charset="UTF-8"' });
  if (!['GET', 'HEAD', 'PROPFIND'].includes(method)) return c.text('This WebDAV address is read only.', 405, { Allow: METHODS });

  const listing = method === 'PROPFIND', children = c.req.header('Depth') !== '0';
  let path = new URL(c.req.url).pathname.slice('/dav'.length) || '/', base = '/dav', client = c.get('drive').forDrive(0);
  if (s.multiDrive) {
    // Each drive is a top folder. Two drives with one name get their number, so both can be opened.
    const labels = s.drives.map((d, i) => s.drives.findIndex(other => other.name === d.name) === i ? d.name : `${d.name} (${i})`);
    const [, first = '', rest = ''] = /^\/([^/]*)(.*)$/.exec(path) || [];
    if (!first) return listing ? multistatus([entry('/dav/', { name: c.env.ROOT_LABEL || 'All drives', mimeType: FOLDER_MIME }), ...(children ? labels.map(label => entry(`/dav/${encodeURIComponent(label)}/`, { name: label, mimeType: FOLDER_MIME })) : [])]) : hint(c);
    let label = ''; try { label = decodeURIComponent(first); } catch { /* Not a drive. */ }
    const index = labels.indexOf(label); if (index < 0) return c.text('No drive has that name.', 404);
    client = client.forDrive(index); base = '/dav/' + encodeURIComponent(label); path = rest || '/';
  }
  const found = path.endsWith('/') ? null : await client.fileAt(path);
  if (found && !folder(found.file)) {
    await allow(c, client, found.parent.breadcrumbs.map(b => b.id));
    if (!openable(found.file)) return c.text('Open Google Docs files in a browser.', 403);
    if (listing) return multistatus([entry(base + found.path, found.file)]);
    // Players ask for the size before every stream; the file's details answer that without opening it.
    if (method === 'HEAD') return new Response(null, { headers: { 'Content-Type': found.file.mimeType, 'Content-Length': String(Number(found.file.size || 0)), 'Accept-Ranges': 'bytes', ...(found.file.modifiedTime ? { 'Last-Modified': new Date(found.file.modifiedTime).toUTCString() } : {}) } });
    return streamFile(c, client, found.file, { download: false, via: 'webdav' });
  }
  const here = await client.resolve(found ? found.path : path);
  await allow(c, client, here.breadcrumbs.map(b => b.id));
  if (!listing) return hint(c);
  return multistatus([entry(base + here.path, { ...here.folder, name: here.breadcrumbs.at(-1)!.name }), ...(children ? (await contents(client, here.folder.id)).map(file => entry(base + here.path + encodeURIComponent(file.name) + (folder(file) ? '/' : ''), file)) : [])]);
}
const hint = (c: Context<AppEnv>) => c.text('This is a WebDAV address. Add it as a network location in VLC, Kodi or your file manager.');
