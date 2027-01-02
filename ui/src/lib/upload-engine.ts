import { START_CHUNK, MAX_CHUNK, CHUNK_UNIT, type UploadSession, type UploadProgress } from '../../../shared/types';
import { api, ApiError, message, request } from './api';
/** Stands in for a File when the bytes come from a website. The Worker copies each part, so nothing passes through this device. */
export interface LinkFile { link: string; name: string; size: number; lastModified: number; type: string; slice: (from: number, to: number) => { size: number } }
export const linkFile = (link: string, name: string, size: number) => ({ link, name, size, lastModified: 0, type: '', slice: (from: number, to: number) => ({ size: to - from }) }) satisfies LinkFile as unknown as File;
export const linkOf = (file: File) => (file as unknown as Partial<LinkFile>).link;
export type UploadStatus = 'queued' | 'uploading' | 'paused' | 'done' | 'cancelled' | 'error';
export interface UploadJob {
  /** The drive the upload targets, fixed when it is queued so browsing elsewhere cannot redirect it. */
  id: string; file: File; path: string; drive: number; status: UploadStatus; committed: number; sent: number;
  chunkSize: number; speed: number; error: string; session?: UploadSession;
}
const SPEED_WINDOW = 5000, SMALL_CHUNK = 8 * 1024 ** 2, GROW_WITHIN = 20_000, STALLED = 120_000, TRIES = 9;
// Small files mostly wait for Drive, so more of them run together. Drive accepts about three new files a second from one account.
const TOGETHER = 6, LARGE_TOGETHER = 3, large = (job: UploadJob) => job.file.size > START_CHUNK;
export function nextChunk(size: number, max = MAX_CHUNK) { return Math.floor(Math.min(size * 4, max, MAX_CHUNK) / CHUNK_UNIT) * CHUNK_UNIT; }
/** Answers that trying again won't change. Everything else may be the connection, or Google being busy. */
const refused = (error: unknown) => error instanceof ApiError && (error.status === 507 || (error.status >= 400 && error.status < 500 && ![408, 425, 429].includes(error.status)));
/** Waits, but not past a pause or the moment the connection comes back. */
function rest(ms: number, signal: AbortSignal) {
  return new Promise<void>(done => {
    const finish = () => { clearTimeout(timer); signal.removeEventListener('abort', finish); globalThis.removeEventListener?.('online', finish); done(); };
    const timer = setTimeout(finish, ms); signal.addEventListener('abort', finish); globalThis.addEventListener?.('online', finish);
  });
}
export interface Transport {
  start(job: UploadJob, signal: AbortSignal): Promise<UploadSession>;
  chunk(job: UploadJob, blob: Blob, signal: AbortSignal, progress: (bytes: number) => void): Promise<UploadProgress>;
  status(token: string, signal?: AbortSignal): Promise<UploadProgress>;
  cancel(token: string): Promise<unknown>;
}
const browserTransport: Transport = {
  start: (job, signal) => linkOf(job.file) ? api.uploadLink(linkOf(job.file)!, job.path, signal, job.drive) : api.uploadSession(job.file, job.path, signal, job.drive),
  chunk(job, blob, signal, progress) {
    if (linkOf(job.file)) return request<UploadProgress>('/api/uploads/link/chunk', { method: 'PUT', signal, headers: { 'X-Upload-Token': job.session!.token, 'X-Upload-Source': job.session!.source || '', 'Content-Range': `bytes ${job.committed}-${job.committed + blob.size - 1}/${job.file.size}` } });
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('PUT', '/api/uploads/chunk'); xhr.setRequestHeader('X-Upload-Token', job.session!.token);
      xhr.setRequestHeader('Content-Range', job.file.size ? `bytes ${job.committed}-${job.committed + blob.size - 1}/${job.file.size}` : 'bytes */0');
      // After a change of network a connection can hang without ever failing.
      let timer = 0, stalled = false; const moving = () => { clearTimeout(timer); timer = window.setTimeout(() => { stalled = true; xhr.abort(); }, STALLED); };
      // Browsers derive Content-Length from this Blob; scripts cannot set that forbidden header.
      xhr.upload.onprogress = event => { moving(); progress(event.loaded); };
      const abort = () => xhr.abort(); signal.addEventListener('abort', abort, { once: true });
      xhr.onloadend = () => { clearTimeout(timer); signal.removeEventListener('abort', abort); };
      xhr.onload = () => { try { const data = JSON.parse(xhr.responseText); if (xhr.status === 308 || xhr.status === 200 || xhr.status === 201) resolve(data); else reject(new ApiError(data.error || 'Chunk failed.', xhr.status)); } catch { reject(new Error('Drive returned an unreadable chunk response.')); } };
      xhr.onerror = () => reject(new Error('The connection was interrupted.'));
      xhr.onabort = () => reject(stalled ? new Error('The connection stopped responding.') : new DOMException('Upload interrupted', 'AbortError'));
      if (signal.aborted) reject(new DOMException('Upload interrupted', 'AbortError')); else { moving(); xhr.send(blob); }
    });
  },
  status: (token, signal) => request<UploadProgress>('/api/uploads/status', { headers: { 'X-Upload-Token': token }, signal: AbortSignal.any([AbortSignal.timeout(30_000), ...(signal ? [signal] : [])]) }),
  cancel: token => request('/api/uploads/session', { method: 'DELETE', headers: { 'X-Upload-Token': token } })
};
export class UploadEngine {
  private active = new Map<string, AbortController>();
  constructor(private jobs: () => UploadJob[], private update: (job: UploadJob) => void, private transport = browserTransport, private wait: typeof rest = rest, private complete = () => {}) {}
  enqueue(files: { file: File; path: string; drive?: number; session?: UploadSession }[]): UploadJob[] {
    const jobs = files.map(({ file, path, drive = 0, session }) => ({ id: crypto.randomUUID(), file, path, drive, session, status: 'queued' as const, committed: 0, sent: 0, chunkSize: START_CHUNK, speed: 0, error: '' }));
    return jobs;
  }
  pump() {
    let big = this.jobs().filter(job => this.active.has(job.id) && large(job)).length;
    for (const job of this.jobs()) {
      if (this.active.size >= TOGETHER) break;
      if (job.status !== 'queued' || this.active.has(job.id) || (large(job) && big >= LARGE_TOGETHER)) continue;
      if (large(job)) big++;
      void this.run(job);
    }
  }
  pause(job: UploadJob) { job.status = 'paused'; job.speed = 0; job.sent = job.committed; this.active.get(job.id)?.abort('paused'); this.update(job); }
  resume(job: UploadJob) { if (job.status === 'uploading') return; job.status = 'queued'; job.error = ''; this.update(job); this.pump(); }
  async cancel(job: UploadJob) {
    job.status = 'cancelled'; job.speed = 0; job.sent = job.committed; this.active.get(job.id)?.abort('cancelled'); this.update(job);
    if (job.session) try { await this.transport.cancel(job.session.token); job.error = ''; } catch (error) { job.error = message(error); } this.update(job);
  }
  // Speed is bytes sent over the last few seconds, across chunk boundaries. A per-chunk average swung from
  // a burst at each chunk's start to near zero while Drive confirmed the chunk.
  private samples = new Map<string, { at: number; sent: number }[]>();
  private rate(job: UploadJob) {
    const now = Date.now(), list = this.samples.get(job.id) ?? [];
    // A retry rewinds `sent` to the committed offset; earlier samples no longer apply.
    if (list.length && job.sent < list.at(-1)!.sent) list.length = 0;
    list.push({ at: now, sent: job.sent });
    while (list.length > 2 && now - list[1].at >= SPEED_WINDOW) list.shift();
    this.samples.set(job.id, list);
    const first = list[0];
    return now - first.at >= 500 ? (job.sent - first.sent) / ((now - first.at) / 1000) : job.speed;
  }
  private publish(job: UploadJob) { if (job.status === 'uploading') job.speed = this.rate(job); this.update(job); }
  private async run(job: UploadJob) {
    const controller = new AbortController(), { signal } = controller; this.active.set(job.id, controller); job.status = 'uploading'; this.publish(job);
    // Keeps the speed falling honestly while no bytes move (waiting for Drive), instead of freezing.
    const tick = setInterval(() => { if (job.status === 'uploading' && !signal.aborted) this.publish(job); }, 1000);
    // After a break, or with a session from before a reload, Drive says how much it already has.
    let failures = 0, ask = !!job.session, restarted = false;
    const restart = () => { job.session = undefined; job.committed = job.sent = 0; ask = false; };
    try {
      while (job.status === 'uploading') {
        const start = job.committed;
        try {
          if (!job.session) {
            const session = await this.transport.start(job, signal);
            if (signal.aborted) {
              const current = this.jobs().find(item => item.id === job.id);
              if (current) { current.session = session; this.update(current); }
              if (signal.reason === 'cancelled') await this.transport.cancel(session.token);
              return;
            }
            job.session = session; this.publish(job);
          } else if (ask) {
            const status = await this.transport.status(job.session.token, signal);
            if (signal.aborted) return;
            this.accept(job, status); ask = false;
            // That website can only send the file from its first byte.
            if (job.session.whole && !status.done && status.committed) restart();
            else if (status.committed > start) failures = 0;
          } else {
            job.chunkSize = job.session.whole ? job.file.size : Math.min(job.chunkSize, job.session.maxChunk);
            const blob = job.file.slice(start, Math.min(start + job.chunkSize, job.file.size)), began = Date.now();
            const result = await this.transport.chunk(job, blob, signal, sent => { job.sent = Math.min(job.file.size, start + sent); this.publish(job); });
            if (signal.aborted) return;
            if (!result.done && result.committed <= start) throw new Error('Google Drive did not save this part.');
            this.accept(job, result); failures = 0;
            // Bigger parts mean fewer waits for Drive, but on a slow connection they would lose more when it breaks.
            if (!result.done && result.committed === start + blob.size && Date.now() - began < GROW_WITHIN) job.chunkSize = nextChunk(job.chunkSize, job.session.maxChunk);
            this.publish(job);
          }
        } catch (error) {
          if (signal.aborted) return;
          job.sent = job.committed; job.speed = 0;
          // A session that expired, or no longer opens after a credential change, starts over once.
          if (error instanceof ApiError && error.status === 410 && job.session && !restarted) { restarted = true; restart(); continue; }
          const offline = globalThis.navigator?.onLine === false;
          if (refused(error) || (!offline && ++failures >= TRIES)) throw error;
          if (failures > 1) job.chunkSize = Math.max(SMALL_CHUNK, Math.floor(job.chunkSize / 2 / CHUNK_UNIT) * CHUNK_UNIT);
          job.error = offline ? 'You’re offline. This upload continues when the connection is back.' : `${message(error)} Trying again (${failures} of ${TRIES - 1})…`; this.publish(job);
          await this.wait(offline ? 30_000 : Math.min(30_000, 500 * 2 ** failures * (1 + Math.random() / 2)), signal);
          if (signal.aborted) return;
          ask = !!job.session;
        }
      }
    } catch (error) {
      if (!signal.aborted) { job.status = error instanceof ApiError && [400, 409, 410].includes(error.status) ? 'error' : 'paused'; job.error = message(error); job.speed = 0; this.publish(job); }
    } finally { clearInterval(tick); this.samples.delete(job.id); this.active.delete(job.id); this.pump(); }
  }
  private accept(job: UploadJob, result: UploadProgress) {
    if (!Number.isSafeInteger(result.committed) || result.committed < 0 || result.committed > job.file.size || (!result.done && result.committed % CHUNK_UNIT !== 0)) throw new Error('Drive returned an invalid committed offset.');
    job.committed = result.committed; job.sent = result.committed; job.error = '';
    if (result.done) { job.status = 'done'; job.speed = 0; }
    this.publish(job); if (result.done) this.complete();
  }
}
