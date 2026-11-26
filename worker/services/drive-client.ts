import { HTTPException } from 'hono/http-exception';
import type { Env } from '../types';
import { FOLDER_MIME, type Breadcrumb, type DriveFile, type DriveListResponse } from '../../shared/types';
import { cacheFor } from './cache-store';
import { oauth, tokenKey } from './oauth';
import { settings } from '../settings';
export const VIRTUAL_ROOT = 'drives';
export const API = 'https://www.googleapis.com/drive/v3';
export const FILE_FIELDS = 'id,name,mimeType,parents,size,modifiedTime,createdTime,md5Checksum,trashed,driveId,capabilities(canDownload,canRename,canTrash,canMoveItemWithinDrive)';
export const FOLDER_SIZE_PAGE_BUDGET = 40;
export const quote = (value: string) => value.replaceAll('\\', '\\\\').replaceAll("'", "\\'");
export function validId(value: unknown): string {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(value)) throw new HTTPException(400, { message: 'Provide a valid Drive ID.' });
  return value;
}
export function cleanName(value: unknown): string {
  if (typeof value !== 'string') throw new HTTPException(400, { message: 'Provide a file or folder name.' });
  const name = value.trim();
  if (!name || name.length > 500 || /[\\/\x00-\x1f\x7f]/.test(name) || ['.', '..', '.password'].includes(name.toLowerCase())) throw new HTTPException(400, { message: 'Names cannot contain slashes, control characters, or reserved path segments.' });
  return name;
}
export function cleanPath(value: unknown = '/') {
  if (typeof value !== 'string' || !value.startsWith('/') || /[\\\x00-\x1f\x7f]/.test(value)) throw new HTTPException(400, { message: 'Provide an absolute folder path.' });
  let segments: string[];
  try { segments = value.split('/').filter(Boolean).map(decodeURIComponent); } catch { throw new HTTPException(400, { message: 'Invalid path encoding.' }); }
  if (segments.length > 32) throw new HTTPException(400, { message: 'Folder paths can contain at most 32 segments.' });
  segments.forEach(cleanName);
  return '/' + segments.map(encodeURIComponent).join('/') + (segments.length ? '/' : '');
}
export async function readJson<T>(request: Request): Promise<T> {
  if (!/^application\/json\b/i.test(request.headers.get('Content-Type') || '')) throw new HTTPException(415, { message: 'Send application/json.' });
  if (Number(request.headers.get('Content-Length') || 0) > 16_384) throw new HTTPException(413, { message: 'This action accepts at most 16 KiB of JSON.' });
  // Bound metadata independently of upload streams, which never pass through here.
  const reader = request.body?.getReader();
  if (!reader) throw new HTTPException(400, { message: 'Send a JSON object.' });
  const chunks: Uint8Array[] = []; let length = 0;
  for (;;) { const part = await reader.read(); if (part.done) break; length += part.value.byteLength; if (length > 16_384) { await reader.cancel(); throw new HTTPException(413, { message: 'This action accepts at most 16 KiB of JSON.' }); } chunks.push(part.value); }
  const buffer = new Uint8Array(length); let offset = 0;
  for (const chunk of chunks) { buffer.set(chunk, offset); offset += chunk.length; }
  try { const value: unknown = JSON.parse(new TextDecoder().decode(buffer)); if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(); return value as T; } catch { throw new HTTPException(400, { message: 'Send a valid JSON object.' }); }
}
export class DriveClient {
  calls = 0;
  readonly cache;
  constructor(readonly env: Env) { this.cache = cacheFor(tokenKey(env) + '\0' + env.DRIVE_ID + '\0' + (env.DRIVES || '')); }
  get multi() { return settings(this.env).multiDrive; }
  count = () => { if (++this.calls > 48) throw new HTTPException(503, { message: 'This operation exceeds the Drive request budget. Open a shallower folder or select fewer items.' }); };
  remaining() { return 48 - this.calls; }
  async token() { return oauth(this.env, this.count); }
  async writable() { if ((await this.token()).readOnly) throw new HTTPException(403, { message: 'This index has read-only access. Authorize the full Drive scope and set DRIVE_SCOPE=drive to enable changes.' }); }
  async request(endpoint: string, params: Record<string, string> = {}, init: RequestInit = {}) {
    const token = await this.token();
    const url = new URL(API + endpoint);
    url.search = new URLSearchParams({ supportsAllDrives: 'true', ...params }).toString();
    for (let attempt = 0; ; attempt++) {
      this.count();
      const headers = new Headers(init.headers); headers.set('Authorization', `Bearer ${token.accessToken}`);
      if (init.body && typeof init.body === 'string') headers.set('Content-Type', 'application/json');
      const response = await fetch(url, { ...init, headers, signal: init.signal || AbortSignal.timeout(20_000) });
      if ((response.status === 429 || response.status >= 500) && (!init.method || init.method === 'GET') && attempt < 1 && this.remaining() > 1) { await response.body?.cancel(); continue; }
      return response;
    }
  }
  async json<T>(endpoint: string, params: Record<string, string> = {}, init: RequestInit = {}): Promise<T> {
    const response = await this.request(endpoint, params, init);
    if (!response.ok) {
      await response.body?.cancel();
      throw new HTTPException(response.status === 404 ? 404 : response.status === 403 ? 403 : 502, { message: response.status === 404 ? 'This item is no longer available.' : response.status === 403 ? 'Google Drive refused access. Check the account scope and folder permissions.' : `Google Drive could not complete the request (HTTP ${response.status}). Try again.` });
    }
    return response.json() as Promise<T>;
  }
  async file(id: string) { return this.cache.remember(`file:${validId(id)}`, () => this.json<DriveFile>(`/files/${id}`, { fields: FILE_FIELDS })); }
  async root() { return (await this.roots())[0].file; }
  /** Every configured top-level drive or folder, with its display name. */
  async roots() {
    return Promise.all(settings(this.env).drives.map(async drive => {
      const file = await this.file(validId(drive.id));
      if (file.mimeType !== FOLDER_MIME || file.trashed) throw new HTTPException(503, { message: `“${drive.name}” must be an available Drive folder or shared drive.` });
      return { file, name: drive.name };
    }));
  }
  async list(folderIds: string[], query = '', pageToken = '', orderBy = 'folder,name', pageSize = 50): Promise<DriveListResponse> {
    const root = await this.root();
    const parents = folderIds.map(id => `'${quote(validId(id))}' in parents`).join(' or ');
    return this.json('/files', {
      includeItemsFromAllDrives: 'true', ...(this.multi ? { corpora: 'allDrives' } : root.driveId ? { corpora: 'drive', driveId: root.driveId } : { corpora: 'user' }),
      q: `(${parents}) and trashed = false and name != '.password'${query ? ' and ' + query : ''}`,
      fields: `nextPageToken,files(${FILE_FIELDS})`, pageSize: String(pageSize), orderBy, ...(pageToken ? { pageToken } : {})
    });
  }
  async resolve(value: unknown = '/') {
    const path = cleanPath(value);
    return this.cache.remember('path:' + path, async () => {
      const parts = path.split('/').filter(Boolean);
      let folder: DriveFile, currentPath = '/', breadcrumbs: Breadcrumb[];
      if (this.multi) {
        // The top level lists the configured drives; it is not a real Drive folder.
        const label = this.env.ROOT_LABEL || 'All drives';
        breadcrumbs = [{ name: label, path: '/', id: VIRTUAL_ROOT }];
        if (!parts.length) return { folder: { id: VIRTUAL_ROOT, name: label, mimeType: FOLDER_MIME } as DriveFile, breadcrumbs, path, virtual: true };
        const name = decodeURIComponent(parts.shift()!), match = settings(this.env).drives.find(d => d.name === name);
        if (!match) throw new HTTPException(404, { message: 'This drive is not part of the index.' });
        folder = (await this.roots()).find(r => r.name === match.name)!.file;
        currentPath = '/' + encodeURIComponent(name) + '/';
        breadcrumbs.push({ name, path: currentPath, id: folder.id });
      } else {
        folder = await this.root();
        breadcrumbs = [{ name: this.env.ROOT_LABEL || folder.name, path: '/', id: folder.id }];
      }
      for (const part of parts) {
        const name = decodeURIComponent(part);
        const result = await this.list([folder.id], `mimeType = '${FOLDER_MIME}' and name = '${quote(name)}'`, '', 'name', 2);
        if (!result.files.length) throw new HTTPException(404, { message: 'This folder is no longer inside the index.' });
        if (result.files.length > 1) throw new HTTPException(409, { message: 'Two folders share this name. Rename one in Google Drive to make the path unambiguous.' });
        folder = result.files[0]; currentPath += part + '/';
        breadcrumbs.push({ name, path: currentPath, id: folder.id });
      }
      return { folder, breadcrumbs, path, virtual: false };
    });
  }
  /** A real Drive folder for a write or upload; the multi-drive top level is not one. */
  async folderAt(value: unknown) {
    const resolved = await this.resolve(value);
    if (resolved.virtual) throw new HTTPException(400, { message: 'Open one of the drives first. Items cannot be added to the drive list itself.' });
    return resolved;
  }
  async contained(id: string): Promise<{ file: DriveFile; path: string }> {
    const roots = await this.roots(), file = await this.file(validId(id));
    if (file.trashed || file.name.toLowerCase() === '.password') throw new HTTPException(404, { message: 'Item not found inside this index.' });
    let current = file; const names: string[] = []; const seen = new Set<string>();
    let top: (typeof roots)[number] | undefined;
    while (!(top = roots.find(r => r.file.id === current.id))) {
      if (seen.has(current.id) || names.length >= 32 || !current.parents?.length || current.trashed || current.name.toLowerCase() === '.password') throw new HTTPException(404, { message: 'Item not found inside this index.' });
      seen.add(current.id); names.unshift(encodeURIComponent(current.name)); current = await this.file(current.parents[0]);
    }
    if (this.multi) names.unshift(encodeURIComponent(top.name));
    return { file, path: '/' + names.join('/') + (file.mimeType === FOLDER_MIME && names.length ? '/' : '') };
  }
  async child(id: string, parent: string) {
    const file = await this.file(validId(id));
    if (file.trashed || !file.parents?.includes(parent) || file.name.toLowerCase() === '.password') throw new HTTPException(404, { message: 'This item is no longer in the selected folder. Refresh and try again.' });
    return file;
  }
  async collision(parent: string, name: string, except?: string) {
    const found = await this.list([parent], `name = '${quote(name)}'`, '', 'name', 2);
    if (found.files.some(file => file.id !== except)) throw new HTTPException(409, { message: `An item named “${name}” already exists in the destination folder.` });
  }
  invalidatePath(path: string) { this.cache.invalidatePath(path); }
  invalidateFolder(id: string) { this.cache.invalidateFolder(id); }
  async sizes(files: DriveFile[]) {
    const revision = this.cache.revision;
    const roots = files.filter(file => file.mimeType === FOLDER_MIME);
    const owner = new Map<string, string>(), totals = new Map<string, number>();
    const queue: string[] = [];
    for (const file of roots) { const cached = this.cache.get<number | null>('size:' + file.id); if (cached !== undefined) file.folderSize = cached; else { owner.set(file.id, file.id); totals.set(file.id, 0); queue.push(file.id); } }
    let pages = 0, complete = true;
    for (let offset = 0; offset < queue.length;) {
      const batch = queue.slice(offset, offset + 50); offset += batch.length; let pageToken = '';
      do {
        if (pages >= FOLDER_SIZE_PAGE_BUDGET || this.remaining() <= 2) { complete = false; break; }
        const page = await this.list(batch, '', pageToken, 'name', 1000); pages++;
        for (const file of page.files) {
          const rootId = owner.get(file.parents?.[0] || ''); if (!rootId) continue;
          if (file.mimeType === FOLDER_MIME) { if (!owner.has(file.id)) { owner.set(file.id, rootId); queue.push(file.id); } }
          else totals.set(rootId, totals.get(rootId)! + Number(file.size || 0));
        }
        pageToken = page.nextPageToken || '';
      } while (pageToken);
      if (!complete) break;
    }
    for (const file of roots) if (totals.has(file.id)) {
      file.folderSize = complete ? totals.get(file.id)! : null;
      if (this.cache.revision === revision) await this.cache.remember('size:' + file.id, async () => file.folderSize!);
    }
    return files;
  }
}
