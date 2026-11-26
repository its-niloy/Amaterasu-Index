import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { AppEnv, DriveAboutResponse, DriveFile, DriveListResponse } from '../types';
import { FOLDER_MIME } from '../../shared/types';
import { quote, validId, FILE_FIELDS, type DriveClient } from '../services/drive-client';
import { signLink } from '../middleware/auth';
import { settings } from '../settings';
import type { Context } from 'hono';
const drive = new Hono<AppEnv>();
export const VERSION = '0.1.0';
drive.get('/config', async c => {
  const s = settings(c.env), signInRequired = s.privateIndex && !c.get('admin') && !c.get('viewer');
  return c.json({
    siteName: c.env.SITE_NAME || 'Amaterasu Index', rootLabel: c.env.ROOT_LABEL || (s.multiDrive ? 'All drives' : 'My Drive'), public: !s.privateIndex,
    // Visitors who still need to sign in never trigger a Drive token request.
    readOnly: signInRequired ? true : (await c.get('drive').token()).readOnly,
    admin: c.get('admin'), adminEnabled: s.adminEnabled, adminPassword: !!c.env.ADMIN_PASSWORD, viewer: c.get('viewer') || null, version: VERSION,
    signInRequired, signIn: { password: s.viewers.length > 0, google: s.googleLogin, adminGoogle: s.googleLogin && s.adminEmails.length > 0 },
    multiDrive: s.multiDrive, searchAll: s.searchAll,
    display: { theme: s.display.theme, accent: s.display.accentName, hue: s.display.accent.hue, tint: s.display.accent.tint,
      showSizes: s.display.showSizes, showModified: s.display.showModified, showQuota: s.display.showQuota, renderReadme: s.display.renderReadme,
      videoDownload: s.display.videoDownload, audioDownload: s.display.audioDownload },
    footer: s.footer
  });
});
/** Adds signed download-domain links when a separate download domain is configured. */
export async function decorate(c: Context<AppEnv>, files: DriveFile[]) {
  const origin = settings(c.env).downloadOrigin;
  if (origin) for (const file of files) if (file.mimeType !== FOLDER_MIME) file.downloadUrl = `${origin}/api/raw/${file.id}?download=1&${await signLink(c.env, file.id)}`;
  return files;
}
async function topLevel(client: DriveClient) {
  return (await client.roots()).map(({ file, name }) => ({ ...file, name, parents: undefined }));
}
drive.get('/files', async c => {
  const client = c.get('drive'), resolved = await client.resolve(c.req.query('path'));
  const sort = c.req.query('sort') || 'name', direction = c.req.query('dir') === 'desc' ? ' desc' : '';
  const field = ({ name: 'name', size: 'quotaBytesUsed', modifiedTime: 'modifiedTime' } as Record<string, string>)[sort] || 'name';
  const pageToken = c.req.query('pageToken') || '';
  const page: DriveListResponse = resolved.virtual ? { files: await topLevel(client) } : await client.cache.remember(`list:${resolved.folder.id}:${field}:${direction}:${pageToken}`, () => client.list([resolved.folder.id], '', pageToken, `folder,${field}${direction}`));
  // Folder totals cost Drive requests, so skip them when sizes are hidden.
  if (c.req.query('sizes') !== 'false' && settings(c.env).display.showSizes) await client.sizes(page.files);
  await decorate(c, page.files);
  const totalSize = page.nextPageToken || pageToken || page.files.some(f => f.mimeType === FOLDER_MIME && f.folderSize == null) ? null : page.files.reduce((sum, f) => sum + (f.mimeType === FOLDER_MIME ? f.folderSize! : Number(f.size || 0)), 0);
  return c.json({ ...resolved, ...page, totalSize });
});
drive.get('/file/:id', async c => { const result = await c.get('drive').contained(c.req.param('id')); await decorate(c, [result.file]); return c.json(result); });
const typeQueries: Record<string, string> = { folder: `mimeType = '${FOLDER_MIME}'`, image: "mimeType contains 'image/'", video: "mimeType contains 'video/'", audio: "mimeType contains 'audio/'", pdf: "mimeType = 'application/pdf'", document: "mimeType contains 'application/vnd.google-apps.' and mimeType != '" + FOLDER_MIME + "'" };
export function searchFilters(query: string, type?: string, size?: string) {
  const words: string[] = [];
  for (const word of query.match(/"[^"]*"|\S+/g) || []) { if (word.startsWith('type:')) type = word.slice(5); else if (word.startsWith('size:')) size = word.slice(5); else words.push(word.replace(/^"|"$/g, '')); }
  if (type && !typeQueries[type]) throw new HTTPException(400, { message: 'Unknown type. Use folder, image, video, audio, pdf, or document.' });
  let sizeTest: ((file: DriveFile) => boolean) | undefined;
  if (size) {
    const match = /^(>=|<=|>|<|=)?(\d+(?:\.\d+)?)(B|KB|MB|GB|TB)?$/i.exec(size);
    if (!match) throw new HTTPException(400, { message: 'Use a size such as >10MB or <=1GB.' });
    const units: Record<string, number> = { B: 1, KB: 1024, MB: 1024 ** 2, GB: 1024 ** 3, TB: 1024 ** 4 };
    const bytes = Number(match[2]) * units[(match[3] || 'B').toUpperCase()];
    sizeTest = file => { if (file.size === undefined) return false; const n = Number(file.size); switch (match[1] || '>') { case '<': return n < bytes; case '<=': return n <= bytes; case '>=': return n >= bytes; case '=': return n === bytes; default: return n > bytes; } };
  }
  return { query: [...words.map(word => `name contains '${quote(word)}'`), ...(type ? [typeQueries[type]] : [])].join(' and '), sizeTest };
}
drive.get('/search', async c => {
  const client = c.get('drive');
  const filters = searchFilters(c.req.query('q') || '', c.req.query('type'), c.req.query('size'));
  if (c.req.query('scope') === 'all') {
    if (!settings(c.env).searchAll) throw new HTTPException(403, { message: 'Searching every drive is turned off for this index.' });
    const files = await searchEverywhere(client, filters.query);
    return c.json({ files: await decorate(c, filters.sizeTest ? files.filter(filters.sizeTest) : files), folderId: '', everywhere: true });
  }
  const resolved = await client.resolve(c.req.query('path'));
  let folderId = resolved.folder.id;
  if (c.req.query('rootId')) { const scope = await client.contained(validId(c.req.query('rootId'))); if (scope.file.mimeType !== FOLDER_MIME) throw new HTTPException(400, { message: 'Search scope must be a folder.' }); folderId = scope.file.id; }
  const folders = resolved.virtual && !c.req.query('rootId') ? (await client.roots()).map(r => r.file.id) : [folderId]; let incomplete = false;
  if (c.req.query('recursive') === 'true') {
    for (let offset = 0; offset < folders.length;) {
      const batch = folders.slice(offset, offset + 50); offset += batch.length; let token = '';
      do {
        if (client.remaining() <= 5 || folders.length >= 500) { incomplete = true; break; }
        const page = await client.list(batch, `mimeType = '${FOLDER_MIME}'`, token, 'name', 1000);
        for (const file of page.files) if (!folders.includes(file.id)) folders.push(file.id);
        token = page.nextPageToken || '';
      } while (token);
      if (incomplete) break;
    }
  }
  // Direct-folder scope is paginated; recursive searches require narrower scope when the bound is reached.
  if (incomplete || folders.length > 100) throw new HTTPException(422, { message: 'This search scope is too large. Open a subfolder or turn off subfolder search.' });
  const pageToken = c.req.query('pageToken') || '';
  const page = await client.cache.remember('search:' + JSON.stringify([folders, filters.query, pageToken]), () => client.list(folders, filters.query, pageToken, 'folder,name'));
  if (filters.sizeTest) page.files = page.files.filter(filters.sizeTest);
  await decorate(c, page.files);
  return c.json({ ...page, folderId });
});
/** Whole-drive search: one query per configured drive, using Drive's index instead of a folder walk. */
async function searchEverywhere(client: DriveClient, query: string) {
  if (!query) throw new HTTPException(400, { message: 'Type a name or filter to search every drive.' });
  const results: DriveFile[] = [], seen = new Set<string>();
  const where = `trashed = false and name != '.password' and ${query}`;
  for (const { file: root } of await client.roots()) {
    let page: DriveListResponse;
    if (root.driveId && root.driveId === root.id) {
      page = await client.json('/files', { corpora: 'drive', driveId: root.id, includeItemsFromAllDrives: 'true', q: where, fields: `files(${FILE_FIELDS})`, pageSize: '50', orderBy: 'folder,name' });
    } else if (!root.parents?.length && !root.driveId) {
      // My Drive root: files the account owns are the ones inside My Drive.
      page = await client.json('/files', { corpora: 'user', q: `'me' in owners and ${where}`, fields: `files(${FILE_FIELDS})`, pageSize: '50', orderBy: 'folder,name' });
    } else {
      const folders = [root.id];
      for (let offset = 0; offset < folders.length && folders.length < 100 && client.remaining() > 8;) {
        const batch = folders.slice(offset, offset + 50); offset += batch.length;
        for (const sub of (await client.list(batch, `mimeType = '${FOLDER_MIME}'`, '', 'name', 1000)).files) if (!folders.includes(sub.id)) folders.push(sub.id);
      }
      page = await client.list(folders.slice(0, 100), query, '', 'folder,name');
    }
    for (const file of page.files) if (!seen.has(file.id)) { seen.add(file.id); results.push(file); }
    if (client.remaining() <= 4) break;
  }
  return results;
}
drive.get('/quota', async c => {
  const client = c.get('drive');
  if (!settings(c.env).display.showQuota && !c.get('admin')) throw new HTTPException(404, { message: 'Storage information is hidden on this index.' });
  return c.json(await client.cache.remember('quota', () => client.json<DriveAboutResponse>('/about', { fields: 'storageQuota' })));
});
drive.get('/links', async c => {
  const client = c.get('drive'), resolved = await client.folderAt(c.req.query('path'));
  const folders = [resolved.folder.id], seen = new Set(folders), links: string[] = []; const origin = new URL(c.req.url).origin;
  for (let offset = 0; offset < folders.length;) {
    const batch = folders.slice(offset, offset + 50); offset += batch.length; let token = '';
    do {
      if (client.remaining() <= 2) throw new HTTPException(422, { message: 'This folder is too large for one link list. Export a subfolder instead.' });
      const page = await client.list(batch, '', token, 'name', 1000);
      for (const file of page.files) { if (file.mimeType === FOLDER_MIME) { if (!seen.has(file.id)) { seen.add(file.id); folders.push(file.id); } } else if (file.capabilities?.canDownload !== false) links.push(`${origin}/api/raw/${file.id}?download=1`); }
      token = page.nextPageToken || '';
    } while (token);
  }
  return c.text(links.join('\n') + (links.length ? '\n' : ''), 200, { 'Content-Disposition': "attachment; filename*=UTF-8''" + encodeURIComponent(resolved.folder.name + '.txt') });
});
export default drive;
