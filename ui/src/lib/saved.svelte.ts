import type { DriveFile, PublicConfig } from '../../../shared/types';
import { FOLDER_MIME } from '../../../shared/types';
/** A video that was left part way through. */
export interface Watching { id: string; name: string; at: number; length: number }
/** Lists kept in this browser only: favourites, past searches and unfinished videos. */
export const saved = $state({ favourites: [] as DriveFile[], searches: [] as string[], watching: [] as Watching[] });
type Name = keyof typeof saved;
const LIMIT = { favourites: 300, searches: 8, watching: 12 };
let owner = '';
const key = (name: Name) => 'amaterasu_' + name + owner;
/** On a private index each account has its own lists, so people sharing a device don't see each other's. */
export function loadSaved(config: PublicConfig | null) {
  if (!config) return;
  owner = config.public ? '' : ':' + (config.viewer || (config.admin ? 'admin' : ''));
  for (const name of ['favourites', 'searches', 'watching'] as const) { let list: unknown = []; try { list = JSON.parse(localStorage.getItem(key(name)) || '[]'); } catch { /* Starts empty. */ } (saved[name] as unknown[]) = Array.isArray(list) ? list.filter(item => name === 'searches' ? typeof item === 'string' : typeof item?.id === 'string' && typeof item.name === 'string') : []; }
}
function put<N extends Name>(name: N, list: (typeof saved)[N]) { saved[name] = list.slice(0, LIMIT[name]) as (typeof saved)[N]; try { localStorage.setItem(key(name), JSON.stringify(saved[name])); } catch { /* Still works until the page closes. */ } }

// A shortcut and its target are one favourite.
const itemId = (file: DriveFile) => file.targetId || file.id;
export const isFavourite = (file: DriveFile) => saved.favourites.some(f => f.id === itemId(file));
export function toggleFavourite(file: DriveFile) {
  const id = itemId(file), { name, mimeType, size, modifiedTime, drive } = file;
  // No path: the item is found by its ID, so a favourite still opens after the item is moved or renamed.
  put('favourites', isFavourite(file) ? saved.favourites.filter(f => f.id !== id) : [{ id, name, mimeType, size: mimeType === FOLDER_MIME ? undefined : size, modifiedTime, drive }, ...saved.favourites]);
}
export function rememberSearch(text: string) { const q = text.trim(); if (q) put('searches', [q, ...saved.searches.filter(s => s.toLowerCase() !== q.toLowerCase())]); }
export const forgetSearches = () => put('searches', []);
/** `at` null: finished, or removed from the row. */
export function rememberWatching(id: string, name: string, at: number | null, length: number) {
  const rest = saved.watching.filter(w => w.id !== id);
  // The very start and end aren't worth coming back to, as when resuming.
  if (at !== null && at > 15 && at < length - 15) put('watching', [{ id, name, at: Math.floor(at), length: Math.floor(length) }, ...rest]); else if (rest.length < saved.watching.length) put('watching', rest);
}
