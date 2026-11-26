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
import { settings } from './settings';
import type { Env } from './types';

const escape = (value: string) => value.replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]!);
/** Puts the site name, default theme and accent into the page before it loads, so nothing flashes. */
export function brand(env: Env, response: Response) {
  if (!(response.headers.get('Content-Type') || '').includes('text/html') || typeof HTMLRewriter === 'undefined') return response;
  const { display } = settings(env), title = escape(env.SITE_NAME || 'Amaterasu Index');
  return new HTMLRewriter()
    .on('html', { element: el => { el.setAttribute('data-default-scheme', display.theme); el.setAttribute('style', `--brand-hue:${display.accent.hue};--tint:${display.accent.tint}`); } })
    .on('title', { element: el => { el.setInnerContent(title, { html: true }); } })
    .transform(response);
}
const app = new Hono<AppEnv>();
app.use('*', secureHeaders({ crossOriginResourcePolicy: 'same-origin', referrerPolicy: 'no-referrer', xFrameOptions: 'SAMEORIGIN' }));
app.use('*', sameOrigin, session, viewerGate);
app.use('/api/*', noStore);
app.use('*', async (c, next) => { c.set('drive', new DriveClient(c.env)); await next(); });
app.route('/api/auth', auth);
app.route('/api', drive);
app.route('/api', media);
app.route('/', media);
app.route('/api/uploads', uploads);
app.route('/api/manage', manage);
app.notFound(async c => {
  if (c.req.path.startsWith('/api/') || /^\/(raw|thumb)\//.test(c.req.path)) return c.json({ error: 'Route not found.' }, 404);
  return brand(c.env, await c.env.ASSETS.fetch(c.req.raw));
});
app.onError((error, c) => {
  const status = error instanceof HTTPException ? error.status : 502;
  // Debug mode writes details to the Worker logs (Cloudflare dashboard → Logs), never to visitors.
  if (settings(c.env).debug) console.error(JSON.stringify({ method: c.req.method, path: c.req.path, status, error: error instanceof Error ? error.stack || error.message : String(error) }));
  // Never echo upstream bodies or URLs, which can contain Google credentials and upload sessions.
  return c.json({ error: error instanceof HTTPException ? error.message : 'The service could not complete this request. Try again.' }, status);
});
export default app;
