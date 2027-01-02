import type { ActivityAction, ActivityEntry, ActivityRole } from '../../../shared/types';
import type { IconName } from '../ui/Icon.svelte';
import { date } from './format';
/** One entry as a sentence: who, what they did, the item, and anything that belongs after it. */
export function describe({ action, who, detail }: ActivityEntry): { icon: IconName; who: string; did: string; after: string } {
  const person = who || (detail === 'guest' ? 'A guest' : 'Someone not signed in');
  const with_ = ({ Password: 'with a password', Google: 'with Google', WebDAV: 'through WebDAV', 'Guest link': 'on a guest link', 'Folder password': 'on a locked folder' } as Record<string, string>)[detail] || '';
  switch (action) {
    case 'sign-in': return { icon: 'login', who: person, did: 'signed in', after: with_ };
    case 'sign-in-failed': return detail === 'Google' ? { icon: 'alert', who: person, did: 'tried to sign in with Google, but has no access', after: '' }
      : { icon: 'alert', who: 'Someone', did: who ? `tried to sign in as ${who} with a wrong password` : 'tried a wrong password', after: detail === 'Password' ? '' : with_ };
    case 'error': return { icon: 'alert', who: person, did: 'got an error:', after: detail };
    case 'download': return { icon: 'download', who: person, did: 'downloaded', after: detail === 'guest' ? 'from a guest link' : detail === 'webdav' ? 'or played it, through WebDAV' : '' };
    case 'upload': return { icon: 'upload', who: person, did: 'uploaded', after: detail === 'link' ? 'from a link' : '' };
    case 'folder': return { icon: 'folder', who: person, did: 'created the folder', after: '' };
    case 'rename': return { icon: 'pencil', who: person, did: `renamed “${detail}” to`, after: '' };
    case 'move': return { icon: 'move', who: person, did: 'moved', after: `to “${detail}”` };
    case 'copy': return { icon: 'copy', who: person, did: 'copied', after: `to “${detail}”` };
    case 'trash': return { icon: 'trash', who: person, did: 'moved', after: 'to trash' };
    case 'restore': return { icon: 'undo', who: person, did: 'restored', after: 'from trash' };
    case 'erase': return { icon: 'trash', who: person, did: 'deleted', after: 'for good' };
    case 'guest-link': { const [ends, password] = detail.split(' '); return { icon: 'guest', who: person, did: 'made a guest link for', after: `until ${date(new Date(Number(ends)).toISOString())}${password ? ', with a password' : ''}` }; }
  }
}
export const ROLES: Record<ActivityRole, string> = { admin: 'Administrator', visitor: 'Visitor account', guest: 'Guest' };
export const ACTIONS: Record<ActivityAction, string> = { 'sign-in': 'sign-ins', 'sign-in-failed': 'failed sign-ins', error: 'errors', download: 'downloads', upload: 'uploads', folder: 'new folders', rename: 'renames', move: 'moves', copy: 'copies', trash: 'moved to trash', restore: 'restored', erase: 'deleted for good', 'guest-link': 'guest links made' };
/** Entries in order, split where the day changes. */
export function byDay(entries: ActivityEntry[], now = new Date()) {
  const key = (d: Date) => d.toDateString(), yesterday = new Date(now); yesterday.setDate(now.getDate() - 1);
  const days: { key: string; label: string; entries: ActivityEntry[] }[] = [];
  for (const entry of entries) {
    const at = new Date(entry.at), day = key(at);
    if (days.at(-1)?.key !== day) days.push({ key: day, label: day === key(now) ? 'Today' : day === key(yesterday) ? 'Yesterday' : date(at.toISOString()), entries: [] });
    days.at(-1)!.entries.push(entry);
  }
  return days;
}
