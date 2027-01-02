import type { ActivityPage, DriveFile, DriveAboutResponse, Listing, PublicConfig, DriveListResponse, MutationResult, UploadSession, Breadcrumb, ScanPage, SharedItem, SharedListing } from '../../../shared/types';
const FOLDER = 'application/vnd.google-apps.folder';
export class ApiError extends Error { constructor(message: string, readonly status: number, readonly passwordRequired = false) { super(message); } }
export async function request<T>(url: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(url, { credentials: 'same-origin', ...init });
  let data: T & { error?: string; passwordRequired?: boolean };
  try { data = await response.json(); } catch { throw new ApiError('The server returned an unreadable response. Try again.', response.status); }
  if (response.status === 401 && (data as { signIn?: boolean }).signIn) window.dispatchEvent(new Event('amaterasu:signin'));
  if (!response.ok && response.status !== 308) throw new ApiError(data.error || `Request failed (HTTP ${response.status}).`, response.status, !!data.passwordRequired);
  return data;
}
function json<T>(url: string, body: unknown, method = 'POST', signal?: AbortSignal) { return request<T>(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal }); }

// ── Drives, Google Drive Index style: drive N lives at `/N:/path` ──────────────
let activeDrive = 0;
/** The drive the visitor is in; API calls and links use it. */
export const setActiveDrive = (drive: number) => { activeDrive = Number.isInteger(drive) && drive >= 0 ? drive : 0; };
export const currentDrive = () => activeDrive;
// The folder last seen at each address, so uploads and changes land in exactly that one, even beside a folder of the same name.
const folderHints = new Map<string, string>();
export const rememberFolder = (path: string, id: string, drive = activeDrive) => { folderHints.set(drive + ':' + path, id); };
export const knownFolder = (path: string, drive = activeDrive) => folderHints.get(drive + ':' + path) || '';
const withDrive = (params: Record<string, string>, drive = activeDrive) => new URLSearchParams({ drive: String(drive), ...params });
/** Parses `/N:/path` and `/N:search`. */
export function parseLocation(pathname: string) {
  const command = /^\/(\d+):([A-Za-z0-9]+)$/.exec(pathname);
  if (command) return { drive: Number(command[1]), command: command[2], path: '' };
  const match = /^\/(\d+):(\/.*)?$/.exec(pathname);
  return match ? { drive: Number(match[1]), command: '', path: match[2] || '/' } : null;
}

export const api = {
  config: () => request<PublicConfig>('/api/config', { cache: 'no-store' }),
  session: () => request<{ admin: boolean; adminEnabled: boolean; viewer: string | null }>('/api/auth/session', { cache: 'no-store' }),
  login: (username: string, password: string) => json<{ admin: boolean }>('/api/auth/login', { username, password }),
  viewerLogin: (username: string, password: string) => json<{ viewer: string }>('/api/auth/viewer', { username, password }),
  logout: () => json<{ admin: boolean }>('/api/auth/logout', {}),
  files: (path = '/', options: Record<string, string> = {}, signal?: AbortSignal) => request<Listing>('/api/files?' + withDrive({ path, ...options }), { signal }),
  file: (id: string, signal?: AbortSignal) => request<{ file: DriveFile; path: string; drive: number }>('/api/file/' + encodeURIComponent(id), { signal }),
  sizes: (path: string, options: Record<string, string> = {}, signal?: AbortSignal) => request<{ sizes: Record<string, number | null>; totalSize: number | null }>('/api/sizes?' + withDrive({ path, ...options }), { signal }),
  item: (path: string, id = '', signal?: AbortSignal) => request<{ file: DriveFile; path: string; drive: number; breadcrumbs: Breadcrumb[] }>('/api/item?' + withDrive({ path, ...(id ? { id } : {}) }), { signal }),
  unlock: (path: string, password: string, id = '') => json<{ unlocked: boolean }>('/api/unlock?' + withDrive({}), { path, password, ...(id ? { id } : {}) }),
  search: (q: string, options: Record<string, string> = {}, signal?: AbortSignal) => request<DriveListResponse>('/api/search?' + withDrive({ q, ...options }), { signal }),
  activity: (kind: string, before = 0, signal?: AbortSignal) => request<ActivityPage>('/api/activity?' + new URLSearchParams({ kind, before: String(before) }), { signal }),
  recent: (pageToken = '', signal?: AbortSignal) => request<DriveListResponse>('/api/recent?' + withDrive(pageToken ? { pageToken } : {}), { signal }),
  /** Restoring from here sends no folder: the server finds where each item was. */
  trash: (pageToken = '', signal?: AbortSignal, here = false) => request<DriveListResponse>('/api/trash?' + withDrive({ ...(pageToken ? { pageToken } : {}), ...(here ? { here: '1' } : {}) }), { signal }),
  share: (id: string, expires: number, password: string) => json<{ token: string; expires: number }>('/api/share', { id, expires, ...(password ? { password } : {}) }),
  shared: (token: string, signal?: AbortSignal) => request<SharedItem>('/api/share/' + encodeURIComponent(token), { signal }),
  sharedFiles: (token: string, id = '', pageToken = '', signal?: AbortSignal) => request<SharedListing>(`/api/share/${encodeURIComponent(token)}/files` + query({ id, pageToken }), { signal }),
  sharedUnlock: (token: string, password: string) => json<{ unlocked: boolean }>(`/api/share/${encodeURIComponent(token)}/unlock`, { password }),
  quota: () => request<DriveAboutResponse>('/api/quota?' + withDrive({})),
  folder: (path: string, name: string, reuse = false, drive = activeDrive, folderId = knownFolder(path, drive)) => json<{ folder: DriveFile; existed: boolean }>('/api/manage/folder?' + withDrive({}, drive), { path, name, reuse, folderId }),
  rename: (path: string, id: string, name: string, folderId = '') => json<{ item: DriveFile }>('/api/manage/rename?' + withDrive({}), { path, id, name, folderId }, 'PATCH'),
  async batch(action: 'move' | 'copy' | 'trash' | 'restore' | 'erase' | 'erase-live', path: string, ids: string[], to?: string, folderId = '', toId = to ? knownFolder(to) : '', drive = activeDrive) {
    const results: MutationResult[] = [];
    for (let offset = 0; offset < ids.length; offset += 12) {
      try {
        const part = await json<{ results: MutationResult[] }>('/api/manage/' + action + '?' + withDrive({}, drive), { path, ids: ids.slice(offset, offset + 12), to, folderId, toId }, action === 'move' ? 'PATCH' : 'POST');
        results.push(...part.results);
      } catch (error) {
        // Earlier groups have already changed Drive; never discard their confirmed outcomes.
        results.push(...ids.slice(offset).map(id => ({ id, ok: false, error: message(error) + ' Refresh the folder before retrying these items.', status: error instanceof ApiError ? error.status : 502 })));
        break;
      }
    }
    return results;
  },
  scan: (body: { path: string; folderId: string } | { cursors: string[] }, drive: number, signal: AbortSignal) => json<ScanPage>('/api/scan?' + withDrive({}, drive), body, 'POST', signal),
  uploadSession: (file: File, path: string, signal: AbortSignal, drive = activeDrive) => json<UploadSession>('/api/uploads/session?' + withDrive({}, drive), { name: file.name, size: file.size, type: file.type, path, folderId: knownFolder(path, drive) }, 'POST', signal),
  uploadLink: (url: string, path: string, signal?: AbortSignal, drive = activeDrive) => json<UploadSession & { name: string }>('/api/uploads/link?' + withDrive({}, drive), { url, path, folderId: knownFolder(path, drive) }, 'POST', signal)
};

export const rawUrl = (id: string, download = false) => `/api/raw/${encodeURIComponent(id)}${download ? '?download=1' : ''}`;
/** A file inside a guest link. */
export const sharedRawUrl = (token: string, id: string, download = false) => `/api/share/${encodeURIComponent(token)}/raw/${encodeURIComponent(id)}${download ? '?download=1' : ''}`;
/** A folder's address: `/N:/Folder/Sub/`. `id` is added only when folders there share a name. */
export const browseUrl = (path: string, drive = activeDrive, id = '') => `/${drive}:${path}` + (id ? '?id=' + encodeURIComponent(id) : '');
/** A breadcrumb's address (with its ID when a same-named folder sits beside it). */
export const crumbUrl = (crumb: Breadcrumb, drive = activeDrive) => browseUrl(crumb.path, drive, crumb.duplicate ? crumb.id : '');
/** Where an item opens: its `/N:/path` (files with `?a=view`), or a lookup by ID when its path isn't known yet. */
export const itemUrl = (file: DriveFile) => file.path != null
  ? `/${file.drive ?? activeDrive}:${file.path}` + query({ a: file.mimeType === FOLDER ? '' : 'view', id: file.duplicate ? file.targetId || file.id : '' })
  : '/open/' + encodeURIComponent(file.id) + (file.mimeType === FOLDER ? '' : '?a=view');
/** The file itself, Google Drive Index style (`/N:/Folder/file.ext`), or the download domain's signed link. */
export const downloadUrl = (file: DriveFile) => file.downloadUrl || (file.path != null ? `/${file.drive ?? activeDrive}:${file.path}` + query({ id: file.duplicate ? file.targetId || file.id : '' }) : rawUrl(file.id, true));
function query(params: Record<string, string>) { const text = new URLSearchParams(Object.entries(params).filter(([, v]) => v)).toString(); return text ? '?' + text : ''; }
/** An address to open the file in another app or player: absolute, and inline rather than as a download. */
export const streamUrl = (file: DriveFile) => { const url = new URL(downloadUrl(file), location.origin); if (!file.downloadUrl && file.path != null) url.searchParams.set('inline', 'true'); return url.href; };
export const searchUrl = (q: string, drive = activeDrive) => `/${drive}:search` + (q ? '?q=' + encodeURIComponent(q) : '');
/** Whether visitors may save this file (Drive permission plus the index's media settings). */
export function canDownload(file: DriveFile, config: PublicConfig | null) {
  if (file.mimeType === FOLDER || file.capabilities?.canDownload === false) return false;
  if (config?.admin || !config?.display) return true;
  if (file.mimeType.startsWith('video/')) return config.display.videoDownload;
  if (file.mimeType.startsWith('audio/')) return config.display.audioDownload;
  return true;
}
/** Kept for links by ID; resolves to the item's `/N:/path` address. */
export const previewUrl = (id: string) => '/open/' + encodeURIComponent(id) + '?a=view';
export const message = (error: unknown) => error instanceof Error ? error.message : 'The action failed. Try again.';
