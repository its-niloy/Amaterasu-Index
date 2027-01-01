import type { Env } from '../types';
import { base64url, unbase64url } from '../middleware/auth';
// `purpose` is part of the key, so a token made for one route never opens on another.
async function key(env: Env, purpose: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode([purpose, env.GOOGLE_CLIENT_ID, env.GOOGLE_CLIENT_SECRET, env.GOOGLE_REFRESH_TOKEN, env.GOOGLE_SERVICE_ACCOUNT || '', env.DRIVE_ID, env.DRIVES || ''].join('\0')));
  return crypto.subtle.importKey('raw', digest, 'AES-GCM', false, ['encrypt', 'decrypt']);
}
/** Encrypts state the browser carries between requests. */
export async function seal(env: Env, purpose: string, value: unknown) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await key(env, purpose), new TextEncoder().encode(JSON.stringify(value))));
  const bytes = new Uint8Array(iv.length + cipher.length); bytes.set(iv); bytes.set(cipher, iv.length); return base64url(bytes);
}
/** Throws on any token this index did not make for `purpose`. */
export async function unseal<T>(env: Env, purpose: string, token: string): Promise<T> {
  const bytes = unbase64url(token);
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(0, 12) }, await key(env, purpose), bytes.slice(12));
  return JSON.parse(new TextDecoder().decode(plain)) as T;
}
