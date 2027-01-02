import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { AppEnv, DriveAboutResponse, DriveFile, DriveListResponse } from '../types';
import { FOLDER_MIME, SCAN_FOLDERS, type ScanCursor, type ScanPage } from '../../shared/types';
import { requireAdmin } from '../middleware/auth';
import { seal, unseal } from '../services/seal';
import { quote, validId, FILE_FIELDS, LISTED, TRASH_MARK, VISIBLE, type DriveClient } from '../services/drive-client';
import { downloadLinks } from '../services/links';
import { settings } from '../settings';
import { requireFolderAccess, unlockFolder, hideLocked, measurable, openedRoot } from '../services/folder-passwords';
import { readJson } from '../services/drive-client';
import { STABLE_TTL } from '../services/cache-store';
import type { Context } from 'hono';
const drive = new Hono<AppEnv>();
export const VERSION = '0.2.0';
drive.get('/config', async c => {
  const s = settings(c.env), signInRequired = s.privateIndex && !c.get('admin') && !c.get('viewer');
  return c.json({
    siteName: c.env.SITE_NAME || 'Amaterasu Index', rootLabel: c.env.ROOT_LABEL || (s.multiDrive ? 'All drives' : 'My Drive'), public: !s.privateIndex,
    // Visitors who still need to sign in never trigger a Drive token request.
    readOnly: signInRequired ? true : (await c.get('drive').token()).readOnly,
    admin: c.get('admin'), adminEnabled: s.adminEnabled, adminPassword: !!c.env.ADMIN_PASSWORD, viewer: c.get('viewer') || null, version: VERSION,
    signInRequired, signIn: { password: s.viewers.length > 0, google: s.googleLogin, adminGoogle: s.googleLogin && s.adminEmails.length > 0 },
    multiDrive: s.multiDrive, searchAll: s.searchAll, drives: signInRequired ? [] : s.drives.map(d => ({ name: d.name })),
    folderPasswords: s.folderPasswords, pageSize: s.pageSize,
    display: { theme: s.display.theme, accent: s.display.accentName, hue: s.display.accent.hue, tint: s.display.accent.tint,
      showSizes: s.display.showSizes, showModified: s.display.showModified, showQuota: s.display.showQuota, renderReadme: s.display.renderReadme, renderHead: s.display.renderHead,
      videoDownload: s.display.videoDownload, audioDownload: s.display.audioDownload },
    footer: s.footer
  });
});
// The name and colours of this index for "Install app". Browsers fetch it without cookies, so it is open and holds nothing private.
drive.get('/manifest.webmanifest', c => {
  const name = c.env.SITE_NAME || 'Amaterasu Index', icon = (file: string, size: string, purpose = 'any') => ({ src: '/brand/' + file, sizes: size, type: 'image/png', purpose });
  return c.json({ id: '/', name, short_name: name.slice(0, 30), start_url: '/', scope: '/', display: 'standalone', background_color: '#111111', theme_color: '#111111',
    icons: [icon('icon-192.png', '192x192'), icon('icon-512.png', '512x512'), icon('icon-maskable.png', '512x512', 'maskable')] }, 200, { 'Content-Type': 'application/manifest+json' });
});
/** An entry of a lookup table, for a name that came from the address. */
const pick = (table: Record<string, string>, key = '') => Object.hasOwn(table, key) ? table[key] : '';
/** Adds signed download-domain links when a separate download domain is configured. */
export async function decorate(c: Context<AppEnv>, files: DriveFile[]) {
  if (!settings(c.env).downloadOrigin) return files;
  const link = await downloadLinks(c);
  for (const file of files) if (file.mimeType !== FOLDER_MIME) file.downloadUrl = await link(file.id);
  return files;
}

/** One page of a folder, after its password check. /files and /sizes read the same cached page. */
async function folderPage(c: Context<AppEnv>) {
  const client = c.get('drive'), resolved = await client.resolve(c.req.query('path'), c.req.query('id'));
  await requireFolderAccess(c, client, resolved.breadcrumbs.map(b => b.id));
  const direction = c.req.query('dir') === 'desc' ? ' desc' : '', pageToken = c.req.query('pageToken') || '';
  const field = pick({ name: 'name', size: 'quotaBytesUsed', modifiedTime: 'modifiedTime' }, c.req.query('sort')) || 'name';
  const page: DriveListResponse = await client.cache.remember(`list:${resolved.folder.id}:${field}:${direction}:${pageToken}`, () => client.list([resolved.folder.id], '', pageToken, `folder,${field}${direction}`, settings(c.env).pageSize, FILE_FIELDS, LISTED));
  // A total is only known for a whole folder on one page, with every subfolder measured.
  const total = () => page.nextPageToken || pageToken || page.files.some(f => f.mimeType === FOLDER_MIME && f.folderSize == null) ? null : page.files.reduce((sum, f) => sum + (f.mimeType === FOLDER_MIME ? f.folderSize! : Number(f.size || 0)), 0);
  return { client, resolved, page, total };
}
/**
 * Shows each shortcut as the item it points to, under the shortcut's own name. Only items inside this index
 * appear: a shortcut can point anywhere the Google account can see, which visitors must not reach through it.
 */
async function followShortcuts(c: Context<AppEnv>, client: DriveClient, files: DriveFile[], verified: string[]) {
  const shortcut = (f: DriveFile) => f.mimeType === 'application/vnd.google-apps.shortcut';
  const shortcuts = files.filter(f => shortcut(f) && f.shortcutDetails?.targetId), found = new Map<string, Awaited<ReturnType<DriveClient['locate']>>>(); let unchecked = 0;
  for (let i = 0; i < shortcuts.length; i += 4) {
    const batch = shortcuts.slice(i, i + 4);
    // Keeps enough of the request budget for the rest of the page. Checked items stay cached, so the next visit gets further.
    if (client.remaining() <= 16) { unchecked += batch.length; continue; }
    await Promise.all(batch.map(async f => {
      try { found.set(f.id, await client.locate(f.shortcutDetails!.targetId, false)); }
      catch (error) { if (client.remaining() <= 0 || !(error instanceof HTTPException) || ![403, 404].includes(error.status)) unchecked++; }
    }));
  }
  const open = new Set<string>();
  for (const index of new Set([...found.values()].map(t => t.drive))) {
    const targets = [...found.values()].filter(t => t.drive === index).map(t => t.file);
    try { for (const file of await hideLocked(c, client.forDrive(index), targets, verified)) open.add(file.id); } catch { unchecked += targets.length; }
  }
  return { unchecked, files: files.flatMap(file => {
    if (!shortcut(file)) return [file];
    const target = found.get(file.id); if (!target || !open.has(target.file.id)) return [];
    const { mimeType, size, modifiedTime, createdTime, md5Checksum, capabilities } = target.file, { shortcutDetails, ...own } = file;
    // The link carries the target's ID, because another item may share its name.
    return [{ ...own, mimeType, size, modifiedTime, createdTime, md5Checksum, capabilities: { ...own.capabilities, canDownload: capabilities?.canDownload }, folderSize: mimeType === FOLDER_MIME ? null : undefined, targetId: target.file.id, path: target.path, drive: target.drive, duplicate: true }];
  }) };
}
drive.get('/files', async c => {
  const { client, resolved, page, total } = await folderPage(c);
  // Folder totals can take dozens of Drive requests, so the listing answers at once and pages ask /api/sizes afterwards.
  if (c.req.query('sizes') === 'true' && settings(c.env).display.showSizes) await client.sizes(await measurable(c, client, page.files, resolved.breadcrumbs.map(b => b.id)));
  const totalSize = total(), { files, unchecked } = await followShortcuts(c, client, page.files, resolved.breadcrumbs.map(b => b.id));
  page.files = files;
  await decorate(c, page.files);
  // Each item's Google Drive Index address inside this drive, so pages link to `/{drive}:/path`.
  // Same-named items get their ID in links, so each one opens exactly.
  const counts = new Map<string, number>(); for (const file of page.files) counts.set(file.name, (counts.get(file.name) || 0) + 1);
  for (const file of page.files) { if (file.targetId) continue; file.path = resolved.path + encodeURIComponent(file.name) + (file.mimeType === FOLDER_MIME ? '/' : ''); file.drive = client.index; if (counts.get(file.name)! > 1) file.duplicate = true; }
  return c.json({ ...resolved, ...page, totalSize, ...(unchecked ? { uncheckedShortcuts: unchecked } : {}) });
});
// Folder totals for one listing page, fetched after the files are already on screen.
drive.get('/sizes', async c => {
  if (!settings(c.env).display.showSizes) return c.json({ sizes: {}, totalSize: null });
  const { client, resolved, page, total } = await folderPage(c);
  await client.sizes(await measurable(c, client, page.files, resolved.breadcrumbs.map(b => b.id)));
  return c.json({ sizes: Object.fromEntries(page.files.filter(f => f.mimeType === FOLDER_MIME).map(f => [f.id, f.folderSize ?? null])), totalSize: total() });
});
drive.get('/file/:id', async c => {
  const client = c.get('drive'), result = await client.locate(c.req.param('id'));
  await requireFolderAccess(c, client.forDrive(result.drive), result.file.mimeType === FOLDER_MIME ? [...result.ancestors, result.file.id] : result.ancestors);
  await decorate(c, [result.file]);
  Object.assign(result.file, { path: result.path, drive: result.drive });
  return c.json({ file: result.file, path: result.path, drive: result.drive });
});
// Opens a password-protected folder (Google Drive Index `.password` files).
drive.post('/unlock', async c => {
  const client = c.get('drive'), body = await readJson<{ path?: unknown; id?: unknown; password?: unknown }>(c.req.raw);
  const resolved = await client.resolve(body.path, body.id);
  const unlocked = await unlockFolder(c, client, resolved.breadcrumbs.map(b => b.id), typeof body.password === 'string' ? body.password : '');
  return c.json({ unlocked });
});
// Finds a file by its path inside a drive, for Google Drive Index style `/0:/Folder/file.ext?a=view` pages.
drive.get('/item', async c => {
  const client = c.get('drive'), found = await client.fileAt(c.req.query('path'), c.req.query('id'));
  await requireFolderAccess(c, client, found.parent.breadcrumbs.map(b => b.id));
  await decorate(c, [found.file]);
  Object.assign(found.file, { path: found.path, drive: client.index });
  return c.json({ file: found.file, path: found.path, drive: client.index, breadcrumbs: found.parent.breadcrumbs });
});
const typeQueries: Record<string, string> = { folder: `mimeType = '${FOLDER_MIME}'`, image: "mimeType contains 'image/'", video: "mimeType contains 'video/'", audio: "mimeType contains 'audio/'", pdf: "mimeType = 'application/pdf'", document: "mimeType contains 'application/vnd.google-apps.' and mimeType != '" + FOLDER_MIME + "'" };
const ORDERS: Record<string, string> = { name: 'folder,name', newest: 'modifiedTime desc', oldest: 'modifiedTime', largest: 'quotaBytesUsed desc', smallest: 'quotaBytesUsed' };
/** A day, or the first day of a month or year. */
function day(value: string) {
  const full = /^\d{4}$/.test(value) ? value + '-01-01' : /^\d{4}-\d\d$/.test(value) ? value + '-01' : value, time = /^\d{4}-\d\d-\d\d$/.test(full) ? Date.parse(full) : NaN;
  // JavaScript reads February 31 as a day in March.
  if (Number.isNaN(time) || new Date(time).toISOString().slice(0, 10) !== full) throw new HTTPException(400, { message: 'Write dates like after:2026-01-31.' });
  return full + 'T00:00:00';
}
/** `inside` also matches the text in documents. Google returns those by relevance and refuses any other order. */
export function searchFilters(query: string, type?: string, size?: string, more: { inside?: boolean; after?: string; before?: string; sort?: string } = {}) {
  const words: string[] = []; let { after, before } = more;
  for (const word of query.match(/"[^"]*"|\S+/g) || []) { if (word.startsWith('type:')) type = word.slice(5); else if (word.startsWith('size:')) size = word.slice(5); else if (word.startsWith('after:')) after = word.slice(6); else if (word.startsWith('before:')) before = word.slice(7); else words.push(word.replace(/^"|"$/g, '')); }
  if (type && !pick(typeQueries, type)) throw new HTTPException(400, { message: 'Unknown type. Use folder, image, video, audio, pdf, or document.' });
  let sizeTest: ((file: DriveFile) => boolean) | undefined;
  if (size) {
    const match = /^(>=|<=|>|<|=)?(\d+(?:\.\d+)?)(B|KB|MB|GB|TB)?$/i.exec(size);
    if (!match) throw new HTTPException(400, { message: 'Use a size such as >10MB or <=1GB.' });
    const units: Record<string, number> = { B: 1, KB: 1024, MB: 1024 ** 2, GB: 1024 ** 3, TB: 1024 ** 4 };
    const bytes = Number(match[2]) * units[(match[3] || 'B').toUpperCase()];
    sizeTest = file => { if (file.size === undefined) return false; const n = Number(file.size); switch (match[1] || '>') { case '<': return n < bytes; case '<=': return n <= bytes; case '>=': return n >= bytes; case '=': return n === bytes; default: return n > bytes; } };
  }
  const text = (word: string) => more.inside ? `fullText contains '${quote(/\s/.test(word) ? `"${word}"` : word)}'` : `name contains '${quote(word)}'`;
  return {
    query: [...words.map(text), ...(type ? [typeQueries[type]] : []), ...(after ? [`modifiedTime >= '${day(after)}'`] : []), ...(before ? [`modifiedTime < '${day(before)}'`] : [])].join(' and '),
    sizeTest, orderBy: more.inside && words.length ? '' : pick(ORDERS, more.sort) || ORDERS.name
  };
}
drive.get('/search', async c => {
  const client = c.get('drive');
  const filters = searchFilters(c.req.query('q') || '', c.req.query('type'), c.req.query('size'), { inside: c.req.query('inside') === 'true', after: c.req.query('after'), before: c.req.query('before'), sort: c.req.query('sort') });
  // The whole drive, like Google Drive Index's /0:search (paginated).
  if (c.req.query('scope') === 'drive') {
    if (!filters.query) throw new HTTPException(400, { message: 'Type a name or filter to search.' });
    const page = await searchDrive(c, client, filters.query, c.req.query('pageToken') || '', settings(c.env).searchPageSize, filters.orderBy);
    if (filters.sizeTest) page.files = page.files.filter(filters.sizeTest);
    for (const file of page.files) file.drive = client.index;
    return c.json({ ...await decorate(c, page.files).then(files => ({ ...page, files })), folderId: '' });
  }
  if (c.req.query('scope') === 'all') {
    if (!settings(c.env).searchAll) throw new HTTPException(403, { message: 'Searching every drive is turned off for this index.' });
    const { files, incomplete } = await searchEverywhere(c, client, filters.query, filters.orderBy);
    return c.json({ files: await decorate(c, filters.sizeTest ? files.filter(filters.sizeTest) : files), folderId: '', everywhere: true, ...(incomplete ? { incomplete } : {}) });
  }
  const resolved = await client.resolve(c.req.query('path'), c.req.query('id'));
  await requireFolderAccess(c, client, resolved.breadcrumbs.map(b => b.id));
  let folderId = resolved.folder.id, verified = resolved.breadcrumbs.map(b => b.id);
  if (c.req.query('rootId')) { const scope = await client.contained(validId(c.req.query('rootId'))); if (scope.file.mimeType !== FOLDER_MIME) throw new HTTPException(400, { message: 'Search scope must be a folder.' }); folderId = scope.file.id; verified = [...scope.ancestors, folderId]; await requireFolderAccess(c, client, verified); }
  const folders = [folderId]; let incomplete = false;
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
  const page = await client.cache.remember('search:' + JSON.stringify([folders, filters.query, pageToken, filters.orderBy]), () => client.list(folders, filters.query, pageToken, filters.orderBy));
  if (filters.sizeTest) page.files = page.files.filter(filters.sizeTest);
  // Subfolder search can reach locked folders below the one the visitor opened.
  page.files = await hideLocked(c, client, page.files, verified);
  await decorate(c, page.files);
  return c.json({ ...page, folderId });
});
/**
 * Searches one whole drive, like Google Drive Index: shared drives and My Drive use Drive's own index;
 * a folder root walks its subfolders (bounded) so results never come from outside the index.
 */
export async function searchDrive(c: Context<AppEnv>, client: DriveClient, query: string, pageToken = '', pageSize = 50, orderBy = ORDERS.name): Promise<DriveListResponse> {
  const page = await findInDrive(client, query, pageToken, pageSize, orderBy);
  // Drive's own index ignores folder passwords, so every whole-drive search filters locked folders here.
  page.files = await hideLocked(c, client, page.files, await openedRoot(c, client));
  return page;
}
/** Every folder inside My Drive, from one list of all folders this account can see. Cached, because a drive's folders rarely change. */
const myDriveFolders = (client: DriveClient, root: DriveFile) => client.cache.remember('folders', async () => {
  const children = new Map<string, string[]>(); let token = '', complete = false;
  // shortcut: reads up to 10,000 folders; beyond that, matches in the folders it missed are left out and the page says so.
  for (let page = 0; page < 10 && !complete && client.remaining() > 6; page++) {
    const found = await client.json<DriveListResponse>('/files', { corpora: 'user', q: `mimeType = '${FOLDER_MIME}' and trashed = false`, fields: 'nextPageToken,files(id,parents)', pageSize: '1000', ...(token ? { pageToken: token } : {}) });
    for (const folder of found.files) for (const parent of folder.parents || []) children.set(parent, [...(children.get(parent) || []), folder.id]);
    token = found.nextPageToken || ''; complete = !token;
  }
  const inside = new Set([root.id]); for (const id of inside) for (const child of children.get(id) || []) inside.add(child);
  return { ids: [...inside], complete };
}, STABLE_TTL);
async function findInDrive(client: DriveClient, query: string, pageToken: string, pageSize: number, orderBy: string, among = VISIBLE, fileFields = FILE_FIELDS): Promise<DriveListResponse> {
  const root = await client.root(), where = query ? `${among} and ${query}` : among;
  const common = { fields: `nextPageToken,files(${fileFields})`, pageSize: String(pageSize), ...(orderBy ? { orderBy } : {}), ...(pageToken ? { pageToken } : {}) };
  if (root.driveId && root.driveId === root.id) return client.json('/files', { corpora: 'drive', driveId: root.id, includeItemsFromAllDrives: 'true', q: where, ...common });
  // My Drive itself. A folder that was shared with this account also has no parents, so it only counts when it is the account's own root.
  if (!root.driveId && (client.drive.id === 'root' || root.id === (await client.file('root')).id)) {
    const page = await client.json<DriveListResponse>('/files', { corpora: 'user', q: `'me' in owners and ${where}`, ...common });
    // The account also owns files outside My Drive: computer backups, and files it put in other people's folders.
    const { ids, complete } = await myDriveFolders(client, root), inside = new Set(ids), files = page.files.filter(file => file.parents?.some(parent => inside.has(parent)));
    return { ...page, files, ...(complete || files.length === page.files.length ? {} : { incomplete: true }) };
  }
  const folders = [root.id]; let offset = 0;
  for (; offset < folders.length && folders.length < 100 && client.remaining() > 8;) {
    const batch = folders.slice(offset, offset + 50); offset += batch.length;
    for (const sub of (await client.list(batch, `mimeType = '${FOLDER_MIME}'`, '', 'name', 1000)).files) if (!folders.includes(sub.id)) folders.push(sub.id);
  }
  const page = await client.list(folders.slice(0, 100), query, pageToken, orderBy, pageSize, fileFields, among);
  return offset < folders.length || folders.length > 100 ? { ...page, incomplete: true } : page;
}
/** Whole-index search: the first page of every configured drive. */
async function searchEverywhere(c: Context<AppEnv>, client: DriveClient, query: string, orderBy: string) {
  if (!query) throw new HTTPException(400, { message: 'Type a name or filter to search every drive.' });
  const results: DriveFile[] = [], seen = new Set<string>(), drives = settings(client.env).drives; let incomplete = false, failures = 0;
  for (const index of drives.keys()) {
    if (client.remaining() <= 4) { incomplete = true; break; }
    try {
      const page = await searchDrive(c, client.forDrive(index), query, '', 50, orderBy); incomplete ||= !!page.incomplete;
      for (const file of page.files) if (!seen.has(file.id)) { seen.add(file.id); file.drive = index; results.push(file); }
    } catch (error) {
      // One drive that was removed or unshared must not hide the results of the others.
      if (!(error instanceof HTTPException) || ++failures === drives.length) throw error;
      incomplete = true;
    }
  }
  // Each drive answers in order, but together they need sorting again.
  const field = orderBy.startsWith('modifiedTime') ? (f: DriveFile) => Date.parse(f.modifiedTime || '') || 0 : orderBy.startsWith('quota') ? (f: DriveFile) => Number(f.size || 0) : null;
  return { files: field ? results.sort((a, b) => (field(a) - field(b)) * (orderBy.endsWith(' desc') ? -1 : 1)) : results, incomplete };
}
// The newest files anywhere in a drive, by when they were added to it.
drive.get('/recent', async c => {
  const client = c.get('drive'), pageToken = c.req.query('pageToken') || '';
  const page = await client.cache.remember('recent:' + pageToken, () => findInDrive(client, `mimeType != '${FOLDER_MIME}'`, pageToken, 50, 'createdTime desc'));
  page.files = await hideLocked(c, client, page.files, await openedRoot(c, client));
  for (const file of page.files) file.drive = client.index;
  await decorate(c, page.files);
  return c.json(page);
});
// What was deleted from a drive, or with `here=1` only what was deleted through this index. Never cached, because people also delete in Google Drive itself.
drive.get('/trash', requireAdmin, async c => {
  const client = c.get('drive'), only = c.req.query('here') === '1' ? `appProperties has { key='${TRASH_MARK}' and value='1' }` : ''; let page: DriveListResponse = { files: [], nextPageToken: c.req.query('pageToken') || '' };
  // Everything inside a deleted folder is listed too. A page can hold nothing else, so it reads on until something shows.
  do {
    page = await findInDrive(client, only, page.nextPageToken || '', 100, 'modifiedTime desc', "trashed = true and name != '.password'", FILE_FIELDS + ',explicitlyTrashed,appProperties');
    page.files = page.files.filter(file => file.explicitlyTrashed !== false);
  } while (!page.files.length && page.nextPageToken && client.remaining() > 24);
  // Where each item was. shortcut: looks up 20 folders a page; items from others show without their place.
  const places = new Map(await Promise.all([...new Set(page.files.map(file => file.parents?.[0] || ''))].filter(Boolean).slice(0, 20).map(async id => [id, await client.contained(id).then(at => at.path, () => '')] as const)));
  for (const file of page.files) { file.path = places.get(file.parents?.[0] || '') || undefined; file.drive = client.index; file.deletedHere = !!file.appProperties?.[TRASH_MARK]; delete file.appProperties; }
  return c.json(page);
});
drive.get('/quota', async c => {
  const client = c.get('drive');
  if (!settings(c.env).display.showQuota && !c.get('admin')) throw new HTTPException(404, { message: 'Storage information is hidden on this index.' });
  return c.json(await client.cache.remember('quota', () => client.json<DriveAboutResponse>('/about', { fields: 'storageQuota' })));
});
drive.get('/links', async c => {
  const client = c.get('drive'), resolved = await client.folderAt(c.req.query('path'), c.req.query('id'));
  const verified = resolved.breadcrumbs.map(b => b.id);
  await requireFolderAccess(c, client, verified);
  const folders = [resolved.folder.id], seen = new Set(folders), links: string[] = []; const origin = new URL(c.req.url).origin;
  for (let offset = 0; offset < folders.length;) {
    const batch = folders.slice(offset, offset + 50); offset += batch.length; let token = '';
    do {
      if (client.remaining() <= 2) throw new HTTPException(422, { message: 'This folder is too large for one link list. Export a subfolder instead.' });
      const page = await client.list(batch, '', token, 'name', 1000);
      // Locked subfolders stay out of the list, as in search.
      for (const file of await hideLocked(c, client, page.files, verified)) { if (file.mimeType === FOLDER_MIME) { if (!seen.has(file.id)) { seen.add(file.id); folders.push(file.id); } } else if (file.capabilities?.canDownload !== false) links.push(`${origin}/api/raw/${file.id}?download=1`); }
      token = page.nextPageToken || '';
    } while (token);
  }
  return c.text(links.join('\n') + (links.length ? '\n' : ''), 200, { 'Content-Disposition': "attachment; filename*=UTF-8''" + encodeURIComponent(resolved.folder.name + '.txt') });
});
interface SealedCursor { drive: number; ids: string[]; pageToken?: string; expires: number }
const SCAN = 'amaterasu-scan', SCAN_FIELDS = 'id,name,mimeType,parents,size,modifiedTime,capabilities(canDownload,canTrash)';
/**
 * One step of a storage scan: a single page of up to 1,000 items from up to 50 folders. The browser carries the
 * folders still to read as sealed cursors, so it can never ask for a folder outside the index.
 */
drive.post('/scan', requireAdmin, async c => {
  const client = c.get('drive'), body = await readJson<{ path?: unknown; folderId?: unknown; cursors?: unknown }>(c.req.raw);
  let ids: string[], pageToken = '', root: ScanPage['root'];
  if (body.cursors === undefined) {
    const { folder, breadcrumbs, path } = await client.folderAt(body.path, body.folderId);
    ids = [folder.id]; root = { id: folder.id, name: breadcrumbs.at(-1)!.name, path };
  } else {
    if (!Array.isArray(body.cursors) || !body.cursors.length || body.cursors.length > SCAN_FOLDERS || body.cursors.some(t => typeof t !== 'string')) throw new HTTPException(400, { message: 'Provide the cursors from the previous scan step.' });
    const cursors = await Promise.all((body.cursors as string[]).map(token => unseal<SealedCursor>(c.env, SCAN, token))).catch(() => []);
    if (!cursors.length || cursors.some(s => s.drive !== client.index || s.expires <= Date.now())) throw new HTTPException(410, { message: 'This scan expired. Scan again to start a new one.' });
    ids = cursors.flatMap(s => s.ids); pageToken = cursors[0].pageToken || '';
    // A Drive page token only continues the exact query it came from.
    if (ids.length > SCAN_FOLDERS || (cursors.length > 1 && cursors.some(s => s.pageToken))) throw new HTTPException(400, { message: 'These scan steps cannot be combined.' });
  }
  const page = await client.list(ids, '', pageToken, 'folder', 1000, SCAN_FIELDS);
  const cursor = async (folders: string[], token?: string): Promise<ScanCursor> => ({ token: await seal(c.env, SCAN, { drive: client.index, ids: folders, pageToken: token, expires: Date.now() + 86400_000 } satisfies SealedCursor), folders: folders.length, more: !!token });
  const found = page.files.filter(f => f.mimeType === FOLDER_MIME).map(f => f.id), next = page.nextPageToken ? [cursor(ids, page.nextPageToken)] : [];
  for (let i = 0; i < found.length; i += SCAN_FOLDERS) next.push(cursor(found.slice(i, i + SCAN_FOLDERS)));
  return c.json({ root, files: page.files, next: await Promise.all(next) } satisfies ScanPage);
});
export default drive;
