// Google Drive Index folder passwords: a folder that holds a `.password` file asks for that password.
// Unlike the original, the password also covers subfolders and files inside, direct links included,
// and the `.password` file itself can never be listed or downloaded.
import type { Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { getCookie, setCookie } from 'hono/cookie';
import type { AppEnv, Env } from '../types';
import type { DriveClient } from './drive-client';
import { quote } from './drive-client';
import { settings } from '../settings';
import { tokenKey } from './oauth';
import { base64url, safeEqual } from '../middleware/auth';

const encoder = new TextEncoder();
export const passwordCookie = (folderId: string) => 'amaterasu_fp_' + folderId;

/** The nearest folder in `chain` (root first) that holds a `.password` file, with its password. One Drive query, cached. */
export async function protectingFolder(client: DriveClient, chain: string[]): Promise<{ folderId: string; password: string } | null> {
  if (!settings(client.env).folderPasswords || !chain.length) return null;
  const ids = chain.slice(-32);
  return client.cache.remember('pw:' + ids.join(','), async () => {
    const found = await client.json<{ files: { id: string; parents?: string[] }[] }>('/files', {
      q: `name = '.password' and trashed = false and (${ids.map(id => `'${quote(id)}' in parents`).join(' or ')})`,
      fields: 'files(id,parents)', pageSize: '50', includeItemsFromAllDrives: 'true', corpora: 'allDrives'
    });
    for (const folderId of [...ids].reverse()) {
      const file = found.files.find(f => f.parents?.includes(folderId));
      if (!file) continue;
      const response = await client.request(`/files/${file.id}`, { alt: 'media' });
      if (!response.ok) { await response.body?.cancel(); throw new HTTPException(502, { message: 'This folder’s password could not be read. Try again.' }); }
      // As in Google Drive Index, the first line is the password.
      return { folderId, password: (await response.text()).split(/\r?\n/)[0] };
    }
    return null;
  });
}

async function proof(env: Env, folderId: string, password: string) {
  const key = await crypto.subtle.importKey('raw', await crypto.subtle.digest('SHA-256', encoder.encode(['amaterasu-folder', tokenKey(env)].join('\0'))), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return base64url(new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(folderId + '\0' + password))));
}

/** Throws 401 unless this visitor unlocked the nearest protected folder (admins always pass). */
export async function requireFolderAccess(c: Context<AppEnv>, client: DriveClient, chain: string[]) {
  if (c.get('admin')) return;
  const lock = await protectingFolder(client, chain);
  if (!lock) return;
  // The proof changes when the password changes, so old unlocks stop working at once.
  if (await safeEqual(getCookie(c, passwordCookie(lock.folderId)) || '', await proof(c.env, lock.folderId, lock.password))) return;
  throw new HTTPException(401, { message: 'This folder is password protected.', cause: { passwordRequired: true } });
}

/** Checks a folder password and remembers the unlock in an HttpOnly cookie. */
export async function unlockFolder(c: Context<AppEnv>, client: DriveClient, chain: string[], password: string) {
  const lock = await protectingFolder(client, chain);
  if (!lock) return false;
  if (!await safeEqual(password, lock.password)) throw new HTTPException(401, { message: 'That password is not correct.', cause: { passwordRequired: true } });
  setCookie(c, passwordCookie(lock.folderId), await proof(c.env, lock.folderId, lock.password), { path: '/', httpOnly: true, secure: true, sameSite: 'Lax', maxAge: settings(c.env).sessionSeconds });
  return true;
}
