// Reads a file from another website for "Upload from a link". The address comes from a person, so every hop is checked.
import { HTTPException } from 'hono/http-exception';
const bad = (message: string) => new HTTPException(400, { message });
/**
 * Only public https:// names. Numeric addresses are refused in every spelling (the URL parser turns 0x7f.1 and
 * 2130706433 into 127.0.0.1 first). A public name that points at a private address is stopped by Cloudflare itself:
 * Workers can only reach the public internet.
 */
export function checkSource(value: unknown, own: string[], from?: string): URL {
  let url: URL; try { if (typeof value !== 'string' || value.length > 4000) throw new Error(); url = new URL(value, from); } catch { throw bad('Paste a full link that starts with https://.'); }
  const host = url.hostname.toLowerCase().replace(/\.+$/, '');
  if (url.protocol !== 'https:') throw bad('Only https:// links can be uploaded.');
  if (url.username || url.password || url.port) throw bad('Use a link without a port number or sign-in details.');
  if (!host.includes('.') || /^[\d.]+$/.test(host) || host.startsWith('[') || /\.(localhost|local|internal|intranet|lan|home|corp|private|test|invalid|onion|arpa)$/.test(host)) throw bad('That link points to a private address.');
  if (own.includes(host)) throw bad('That link points to this index. Copy the file here instead.');
  url.hash = ''; return url;
}
export interface Source { response: Response; url: URL }
/** Follows redirects by hand, so each new address passes the same checks. No cookie or token is ever sent. */
export async function openSource(value: unknown, own: string[], headers: Record<string, string>, signal?: AbortSignal): Promise<Source> {
  let url = checkSource(value, own);
  for (let hop = 0; hop <= 5; hop++) {
    const response = await fetch(url, { headers: { 'Accept-Encoding': 'identity', ...headers }, redirect: 'manual', signal }).catch(() => { throw new HTTPException(502, { message: 'That website did not answer. Check the link and try again.' }); });
    if (![301, 302, 303, 307, 308].includes(response.status)) return { response, url };
    await response.body?.cancel(); url = checkSource(response.headers.get('Location'), own, url.href);
  }
  throw bad('That link redirects too many times.');
}
/** The name the website gives the file, or the last part of its address, made safe for Drive. */
export function sourceName(response: Response, url: URL) {
  const header = response.headers.get('Content-Disposition') || ''; let name = '';
  try { name = decodeURIComponent(/filename\*\s*=\s*UTF-8''([^;]+)/i.exec(header)?.[1] || ''); } catch { /* Falls back below. */ }
  name ||= /filename\s*=\s*"([^"]*)"/i.exec(header)?.[1] || /filename\s*=\s*([^;]+)/i.exec(header)?.[1] || '';
  if (!name) { const last = url.pathname.split('/').filter(Boolean).at(-1) || ''; try { name = decodeURIComponent(last); } catch { name = last; } }
  return name.replace(/[\\/\x00-\x1f\x7f]/g, '-').trim().slice(0, 200) || url.hostname;
}
