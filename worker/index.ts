import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { secureHeaders } from 'hono/secure-headers';
import type { AppEnv } from './types';
import { DriveClient } from './services/drive-client';
import { sameOrigin, session, viewerGate } from './middleware/auth';
import { noStore } from './middleware/cache';
import auth from './routes/auth';
import drive from './routes/drive';
import media from './routes/media';
import uploads from './routes/uploads';
import manage from './routes/manage';
import share from './routes/share';
import activity from './routes/activity';
import { dav } from './routes/dav';
import { gdi } from './routes/gdi';
import { asText, settings } from './settings';
import { brand, shell } from './brand';
import { recordError } from './services/activity';
export { brand };

const app = new Hono<AppEnv>();
app.use('*', async (c, next) => { c.env = asText(c.env); await next(); });
app.use('*', secureHeaders({ crossOriginResourcePolicy: 'same-origin', referrerPolicy: 'no-referrer', xFrameOptions: 'SAMEORIGIN' }));
// Google Drive Index's region and network blocks run before anything else.
app.use('*', async (c, next) => {
  const s = settings(c.env), cf = (c.req.raw as Request & { cf?: { country?: string; asn?: number } }).cf;
  if ((cf?.country && s.blockedRegions.includes(cf.country.toUpperCase())) || (cf?.asn && s.blockedAsns.includes(cf.asn))) return c.text('Access denied in your region.', 403);
  await next();
});
app.use('*', sameOrigin, session, viewerGate);
app.use('/api/*', noStore);
app.use('*', async (c, next) => {
  // API calls name their drive with `?drive=N` (the N in `/N:/path`).
  const index = Number(c.req.query('drive') || 0);
  // A page left open while the drives were changed must not write to another drive.
  if (!['GET', 'HEAD'].includes(c.req.method) && !settings(c.env).drives[index]) throw new HTTPException(404, { message: 'This drive is no longer in the index. Reload the page.' });
  c.set('driveIndex', index); c.set('drive', new DriveClient(c.env, index)); await next();
});
app.all('/dav', dav);
app.all('/dav/*', dav);
app.use('*', gdi);
app.route('/api/auth', auth);
app.route('/api/share', share);
app.route('/api/activity', activity);
app.route('/api', drive);
app.route('/api', media);
app.route('/', media);
app.route('/api/uploads', uploads);
app.route('/api/manage', manage);
app.notFound(async c => {
  const { path, method } = c.req;
  if (/^\/(api|raw|thumb)\//.test(path) || (method !== 'GET' && method !== 'HEAD')) return c.json({ error: 'Route not found.' }, 404);
  const asset = path === '/' ? null : await c.env.ASSETS.fetch(c.req.raw);
  if (asset && asset.status !== 404) return brand(c.env, asset);
  // A file from an older version is gone. Answering with the app would leave that in the browser's cache for a year.
  if (path.startsWith('/assets/')) return c.text('Not found', 404, { 'Cache-Control': 'no-store' });
  const page = await shell(c), headers = new Headers(page.headers);
  if (path.startsWith('/s/')) headers.set('X-Robots-Tag', 'noindex');
  return new Response(page.body, { status: page.status, headers });
});
app.onError((error, c) => {
  const status = error instanceof HTTPException ? error.status : 502;
  // Debug mode writes details to the Worker logs (Cloudflare dashboard → Logs), never to visitors.
  if (settings(c.env).debug) console.error(JSON.stringify({ method: c.req.method, path: c.req.path, status, error: error instanceof Error ? error.stack || error.message : String(error) }));
  // A browser gets a message written for people either way, so that is what the history keeps.
  if (status >= 500) recordError(c, error instanceof HTTPException ? error.message : 'The service could not complete this request.');
  // Never echo upstream bodies or URLs, which can contain Google credentials and upload sessions.
  const extra = error instanceof HTTPException && (error.cause as { passwordRequired?: boolean } | undefined)?.passwordRequired ? { passwordRequired: true } : {};
  return c.json({ error: error instanceof HTTPException ? error.message : 'The service could not complete this request. Try again.', ...extra }, status);
});
export default app;
