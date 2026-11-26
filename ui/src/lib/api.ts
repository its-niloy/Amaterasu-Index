import type { DriveFile, DriveAboutResponse, Listing, PublicConfig, DriveListResponse, MutationResult, UploadSession } from '../../../shared/types';
export class ApiError extends Error { constructor(message: string, readonly status: number) { super(message); } }
export async function request<T>(url: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(url, { credentials: 'same-origin', ...init });
  let data: T & { error?: string };
  try { data = await response.json(); } catch { throw new ApiError('The server returned an unreadable response. Try again.', response.status); }
  if (response.status === 401 && (data as { signIn?: boolean }).signIn) window.dispatchEvent(new Event('amaterasu:signin'));
  if (!response.ok && response.status !== 308) throw new ApiError(data.error || `Request failed (HTTP ${response.status}).`, response.status);
  return data;
}
function json<T>(url: string, body: unknown, method = 'POST', signal?: AbortSignal) { return request<T>(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal }); }
export const api = {
  config: () => request<PublicConfig>('/api/config'),
  session: () => request<{ admin: boolean; adminEnabled: boolean; viewer: string | null }>('/api/auth/session'),
  login: (username: string, password: string) => json<{ admin: boolean }>('/api/auth/login', { username, password }),
  viewerLogin: (username: string, password: string) => json<{ viewer: string }>('/api/auth/viewer', { username, password }),
  logout: () => json<{ admin: boolean }>('/api/auth/logout', {}),
  files: (path = '/', options: Record<string, string> = {}, signal?: AbortSignal) => request<Listing>('/api/files?' + new URLSearchParams({ path, ...options }), { signal }),
  file: (id: string, signal?: AbortSignal) => request<{ file: DriveFile; path: string }>('/api/file/' + encodeURIComponent(id), { signal }),
  search: (q: string, options: Record<string, string> = {}, signal?: AbortSignal) => request<DriveListResponse>('/api/search?' + new URLSearchParams({ q, ...options }), { signal }),
  quota: () => request<DriveAboutResponse>('/api/quota'),
  folder: (path: string, name: string, reuse = false) => json<{ folder: DriveFile; existed: boolean }>('/api/manage/folder', { path, name, reuse }),
  rename: (path: string, id: string, name: string) => json<{ item: DriveFile }>('/api/manage/rename', { path, id, name }, 'PATCH'),
  async batch(action: 'move' | 'trash', path: string, ids: string[], to?: string) {
    const results: MutationResult[] = [];
    for (let offset = 0; offset < ids.length; offset += 12) {
      try {
        const part = await json<{ results: MutationResult[] }>('/api/manage/' + action, { path, ids: ids.slice(offset, offset + 12), to }, action === 'move' ? 'PATCH' : 'POST');
        results.push(...part.results);
      } catch (error) {
        // Earlier groups have already changed Drive; never discard their confirmed outcomes.
        results.push(...ids.slice(offset).map(id => ({ id, ok: false, error: message(error) + ' Refresh the folder before retrying these items.', status: error instanceof ApiError ? error.status : 502 })));
        break;
      }
    }
    return results;
  },
  uploadSession: (file: File, path: string, signal: AbortSignal) => json<UploadSession>('/api/uploads/session', { name: file.name, size: file.size, type: file.type, path }, 'POST', signal)
};
export const rawUrl = (id: string, download = false) => `/api/raw/${encodeURIComponent(id)}${download ? '?download=1' : ''}`;
/** Where to save a file: the download domain when configured, otherwise this site. */
export const downloadUrl = (file: DriveFile) => file.downloadUrl || rawUrl(file.id, true);
/** Whether visitors may save this file (Drive permission plus the index's media settings). */
export function canDownload(file: DriveFile, config: PublicConfig | null) {
  if (file.mimeType === 'application/vnd.google-apps.folder' || file.capabilities?.canDownload === false) return false;
  if (config?.admin || !config?.display) return true;
  if (file.mimeType.startsWith('video/')) return config.display.videoDownload;
  if (file.mimeType.startsWith('audio/')) return config.display.audioDownload;
  return true;
}
export const browseUrl = (path: string) => '/?path=' + encodeURIComponent(path);
export const previewUrl = (id: string) => '/preview/' + encodeURIComponent(id);
export const message = (error: unknown) => error instanceof Error ? error.message : 'The action failed. Try again.';
