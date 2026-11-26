import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { AppEnv } from '../types';
import { FOLDER_MIME } from '../../shared/types';
import { settings } from '../settings';
const media = new Hono<AppEnv>();
const OFFICE = 'application/vnd.openxmlformats-officedocument.';
export const EXPORTS: Record<string, { mime: string; extension: string }> = {
  'application/vnd.google-apps.document': { mime: OFFICE + 'wordprocessingml.document', extension: '.docx' },
  'application/vnd.google-apps.spreadsheet': { mime: OFFICE + 'spreadsheetml.sheet', extension: '.xlsx' },
  'application/vnd.google-apps.presentation': { mime: OFFICE + 'presentationml.presentation', extension: '.pptx' },
  'application/vnd.google-apps.drawing': { mime: 'application/pdf', extension: '.pdf' },
  'application/vnd.google-apps.script': { mime: 'application/vnd.google-apps.script+json', extension: '.json' }
};
const EXPORT_EXTENSIONS: Record<string, string> = {
  ...Object.fromEntries(Object.values(EXPORTS).map(format => [format.mime, format.extension])),
  'application/vnd.oasis.opendocument.text': '.odt', 'application/vnd.oasis.opendocument.spreadsheet': '.ods',
  'application/vnd.oasis.opendocument.presentation': '.odp', 'application/rtf': '.rtf',
  'text/plain': '.txt', 'text/html': '.html', 'text/markdown': '.md', 'text/csv': '.csv', 'text/tab-separated-values': '.tsv',
  'application/zip': '.zip', 'application/epub+zip': '.epub', 'image/jpeg': '.jpg', 'image/png': '.png', 'image/svg+xml': '.svg'
};
function disposition(name: string, attachment: boolean) { return `${attachment ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(name).replaceAll("'", '%27')}`; }
media.get('/raw/:fileId', async c => {
  const client = c.get('drive'), { file } = await client.contained(c.req.param('fileId'));
  if (file.mimeType === FOLDER_MIME) throw new HTTPException(400, { message: 'Folders cannot be downloaded as a single file. Use Download links.' });
  if (file.capabilities?.canDownload === false) throw new HTTPException(403, { message: 'Google Drive does not allow downloading this file.' });
  const { display } = settings(c.env), wantsDownload = c.req.query('download') === '1';
  // Streaming for the built-in player stays available; only saving the file is turned off.
  if (wantsDownload && !c.get('admin') && ((file.mimeType.startsWith('video/') && !display.videoDownload) || (file.mimeType.startsWith('audio/') && !display.audioDownload))) throw new HTTPException(403, { message: 'Downloads are turned off for this kind of file. You can still play it here.' });
  const format = EXPORTS[file.mimeType];
  const headers = new Headers();
  for (const name of ['Range', 'If-None-Match', 'If-Modified-Since', 'If-Range']) { const value = c.req.header(name); if (value) headers.set(name, value); }
  const response = await client.request(`/files/${file.id}${format ? '/export' : ''}`, format ? { mimeType: format.mime } : { alt: 'media' }, { headers });
  const out = new Headers();
  for (const name of ['Content-Type', 'Content-Length', 'Content-Range', 'Accept-Ranges', 'ETag', 'Last-Modified']) { const value = response.headers.get(name); if (value) out.set(name, value); }
  out.set('Content-Disposition', disposition(file.name + (format?.extension || ''), wantsDownload));
  out.set('Cache-Control', 'private, no-cache');
  // Active documents run on an opaque origin, even when a visitor opens the raw URL directly.
  out.set('Content-Security-Policy', 'sandbox; default-src \'none\'; media-src \'self\'; img-src \'self\' data:; style-src \'unsafe-inline\'');
  out.set('X-Content-Type-Options', 'nosniff');
  return new Response(response.body, { status: response.status, headers: out });
});
media.get('/export/:fileId', async c => {
  const client = c.get('drive'), { file } = await client.contained(c.req.param('fileId'));
  if (file.capabilities?.canDownload === false) throw new HTTPException(403, { message: 'Downloading is disabled for this file.' });
  const requested = c.req.query('mimeType') || EXPORTS[file.mimeType]?.mime || '';
  if (!file.mimeType.startsWith('application/vnd.google-apps.') || !requested || requested.length > 200 || /[\r\n]/.test(requested)) throw new HTTPException(400, { message: 'Choose an export format for a Google Workspace file.' });
  const response = await client.request(`/files/${file.id}/export`, { mimeType: requested });
  const headers = new Headers({ 'Content-Type': requested, 'Content-Disposition': disposition(file.name + (EXPORT_EXTENSIONS[requested] || ''), true), 'Cache-Control': 'private, no-cache' });
  return new Response(response.body, { status: response.status, headers });
});
media.get('/thumb/:fileId', async c => {
  const client = c.get('drive'), { file } = await client.contained(c.req.param('fileId'));
  const metadata = await client.json<{ thumbnailLink?: string }>(`/files/${file.id}`, { fields: 'thumbnailLink' });
  if (!metadata.thumbnailLink) throw new HTTPException(404, { message: 'No thumbnail is available.' });
  const url = new URL(metadata.thumbnailLink);
  if (url.protocol !== 'https:' || !(url.hostname.endsWith('.googleusercontent.com') || url.hostname.endsWith('.google.com'))) throw new HTTPException(502, { message: 'Drive returned an unexpected thumbnail host.' });
  client.count();
  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw new HTTPException(404, { message: 'Thumbnail is unavailable.' });
  const type = response.headers.get('Content-Type') || '';
  if (!type.startsWith('image/')) throw new HTTPException(502, { message: 'Invalid thumbnail format.' });
  const privateIndex = settings(c.env).privateIndex;
  return new Response(response.body, { headers: { 'Content-Type': type, 'Cache-Control': privateIndex ? 'private, max-age=3600' : 'public, max-age=3600', 'Content-Security-Policy': 'sandbox' } });
});
export default media;
