import { START_CHUNK, MAX_CHUNK, CHUNK_UNIT, type UploadSession, type UploadProgress } from '../../../shared/types';
import { api, ApiError, message, request } from './api';
export type UploadStatus = 'queued' | 'uploading' | 'paused' | 'done' | 'cancelled' | 'error';
export interface UploadJob {
  id: string; file: File; path: string; status: UploadStatus; committed: number; sent: number;
  chunkSize: number; speed: number; error: string; session?: UploadSession;
}
export function nextChunk(size: number, max = MAX_CHUNK) { return Math.floor(Math.min(size * 2, max, MAX_CHUNK) / CHUNK_UNIT) * CHUNK_UNIT; }
export interface Transport {
  start(file: File, path: string, signal: AbortSignal): Promise<UploadSession>;
  chunk(job: UploadJob, blob: Blob, signal: AbortSignal, progress: (bytes: number) => void): Promise<UploadProgress>;
  status(token: string, signal?: AbortSignal): Promise<UploadProgress>;
  cancel(token: string): Promise<unknown>;
}
const browserTransport: Transport = {
  start: api.uploadSession,
  chunk(job, blob, signal, progress) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('PUT', '/api/uploads/chunk'); xhr.setRequestHeader('X-Upload-Token', job.session!.token);
      xhr.setRequestHeader('Content-Range', job.file.size ? `bytes ${job.committed}-${job.committed + blob.size - 1}/${job.file.size}` : 'bytes */0');
      // Browsers derive Content-Length from this Blob; scripts cannot set that forbidden header.
      xhr.upload.onprogress = event => progress(event.loaded);
      const abort = () => xhr.abort(); signal.addEventListener('abort', abort, { once: true });
      xhr.onloadend = () => signal.removeEventListener('abort', abort);
      xhr.onload = () => { try { const data = JSON.parse(xhr.responseText); if (xhr.status === 308 || xhr.status === 200 || xhr.status === 201) resolve(data); else reject(new ApiError(data.error || 'Chunk failed.', xhr.status)); } catch { reject(new Error('Drive returned an unreadable chunk response.')); } };
      xhr.onerror = () => reject(new Error('The connection was interrupted.'));
      xhr.onabort = () => reject(new DOMException('Upload interrupted', 'AbortError'));
      if (signal.aborted) reject(new DOMException('Upload interrupted', 'AbortError')); else xhr.send(blob);
    });
  },
  status: (token, signal) => request<UploadProgress>('/api/uploads/status', { headers: { 'X-Upload-Token': token }, signal }),
  cancel: token => request('/api/uploads/session', { method: 'DELETE', headers: { 'X-Upload-Token': token } })
};
export class UploadEngine {
  private active = new Map<string, AbortController>();
  constructor(private jobs: () => UploadJob[], private update: (job: UploadJob) => void, private transport = browserTransport, private sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms)), private complete = () => {}) {}
  enqueue(files: { file: File; path: string }[]) {
    const jobs = files.map(({ file, path }) => ({ id: crypto.randomUUID(), file, path, status: 'queued' as const, committed: 0, sent: 0, chunkSize: START_CHUNK, speed: 0, error: '' }));
    return jobs;
  }
  pump() { for (const job of this.jobs()) { if (this.active.size >= 2) break; if (job.status === 'queued' && !this.active.has(job.id)) void this.run(job); } }
  pause(job: UploadJob) { job.status = 'paused'; job.speed = 0; job.sent = job.committed; this.active.get(job.id)?.abort('paused'); this.update(job); }
  resume(job: UploadJob) { if (this.active.has(job.id)) return; job.status = 'queued'; job.error = ''; this.update(job); this.pump(); }
  async cancel(job: UploadJob) {
    job.status = 'cancelled'; job.speed = 0; job.sent = job.committed; this.active.get(job.id)?.abort('cancelled'); this.update(job);
    if (job.session) try { await this.transport.cancel(job.session.token); job.error = ''; } catch (error) { job.error = message(error); } this.update(job);
  }
  private publish(job: UploadJob) { this.update(job); }
  private async run(job: UploadJob) {
    const controller = new AbortController(); this.active.set(job.id, controller); job.status = 'uploading'; this.publish(job);
    try {
      if (!job.session) { job.session = await this.transport.start(job.file, job.path, controller.signal); if (!controller.signal.aborted) this.publish(job); }
      else { const status = await this.transport.status(job.session.token, controller.signal); if (!controller.signal.aborted) this.accept(job, status); }
      if (controller.signal.aborted) {
        const current = this.jobs().find(item => item.id === job.id);
        if (current) { current.session = job.session; this.update(current); }
        if (controller.signal.reason === 'cancelled') await this.transport.cancel(job.session.token);
        return;
      }
      job.chunkSize = Math.min(job.chunkSize, job.session.maxChunk);
      let failures = 0;
      while (job.status === 'uploading') {
        const start = job.committed, began = performance.now();
        const blob = job.file.slice(start, Math.min(start + job.chunkSize, job.file.size));
        try {
          const result = await this.transport.chunk(job, blob, controller.signal, sent => { job.sent = Math.min(job.file.size, start + sent); job.speed = sent / Math.max(0.001, (performance.now() - began) / 1000); this.publish(job); });
          if (controller.signal.aborted) return;
          this.accept(job, result);
          if (!result.done && result.committed <= start) throw new Error('Drive did not commit this chunk.');
          job.speed = result.done ? 0 : (job.committed - start) / Math.max(0.001, (performance.now() - began) / 1000);
          if (!result.done && job.committed === start + blob.size) job.chunkSize = nextChunk(job.chunkSize, job.session.maxChunk);
          failures = 0; this.publish(job);
        } catch (error) {
          if (controller.signal.aborted) return;
          job.sent = job.committed; job.speed = 0;
          if (error instanceof ApiError && [400, 401, 403, 409, 410].includes(error.status)) throw error;
          if (++failures >= 5) throw error;
          job.error = `Connection interrupted. Checking committed bytes (retry ${failures}/5)…`; this.publish(job);
          await this.sleep(Math.min(8000, 500 * 2 ** failures));
          if (controller.signal.aborted) return;
          const status = await this.transport.status(job.session.token, controller.signal);
          if (controller.signal.aborted) return;
          this.accept(job, status);
          job.chunkSize = Math.max(START_CHUNK, Math.floor(job.chunkSize / 2 / CHUNK_UNIT) * CHUNK_UNIT);
        }
      }
    } catch (error) {
      if (!controller.signal.aborted) { job.status = error instanceof ApiError && [400, 409, 410].includes(error.status) ? 'error' : 'paused'; job.error = message(error); job.speed = 0; this.publish(job); }
    } finally { this.active.delete(job.id); this.pump(); }
  }
  private accept(job: UploadJob, result: UploadProgress) {
    if (!Number.isSafeInteger(result.committed) || result.committed < 0 || result.committed > job.file.size || (!result.done && result.committed % CHUNK_UNIT !== 0)) throw new Error('Drive returned an invalid committed offset.');
    job.committed = result.committed; job.sent = result.committed; job.error = '';
    if (result.done) { job.status = 'done'; job.speed = 0; this.complete(); }
    this.publish(job);
  }
}
