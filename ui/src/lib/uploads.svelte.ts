import { UploadEngine, linkOf, type UploadJob } from './upload-engine';
import { invalidateDirectory, refreshQuota, toast } from './stores.svelte';
import { currentDrive } from './api';
import type { UploadSession } from '../../../shared/types';
export const uploadQueue = $state({ jobs: [] as UploadJob[] });
export const uploads = new UploadEngine(() => uploadQueue.jobs, job => { remember(job); const i = uploadQueue.jobs.findIndex(j => j.id === job.id); if (i >= 0) uploadQueue.jobs[i] = { ...job }; }, undefined, undefined, finished);
let completed = 0;
/** One message when the queue is empty, however many files were in it. */
function finished() {
  completed++; invalidateDirectory();
  if (uploadQueue.jobs.some(j => j.status === 'queued' || j.status === 'uploading')) return;
  toast(completed === 1 ? 'Upload complete.' : `${completed} uploads complete.`); completed = 0; void refreshQuota();
}

// Sessions outlive a reload: adding the same file to the same folder again continues where Drive left off.
const KEY = 'amaterasu_uploads';
const LIVE = ['queued', 'uploading', 'paused'];
const fingerprint = (job: UploadJob) => [job.drive, job.path, job.file.name, job.file.size, job.file.lastModified].join('|');
function saved(): Record<string, UploadSession & { at: number }> { try { return JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch { return {}; } }
function remember(job: UploadJob) {
  // A link can simply be added again.
  if (linkOf(job.file)) return;
  const all = saved(), key = fingerprint(job), keep = !!job.session && LIVE.includes(job.status);
  if (keep ? all[key]?.token === job.session!.token : !(key in all)) return;
  if (keep) all[key] = { ...job.session!, at: Date.now() }; else delete all[key];
  // The Worker accepts a session for seven days.
  for (const [k, v] of Object.entries(all)) if (Date.now() - v.at > 6 * 86_400_000) delete all[k];
  try { localStorage.setItem(KEY, JSON.stringify(all)); } catch { /* Resuming after a reload is optional. */ }
}
export function enqueue(files: { file: File; path: string; drive?: number; session?: UploadSession }[]) {
  // The same file, already on its way to the same folder, is not sent twice.
  const all = saved(), waiting = new Set(uploadQueue.jobs.filter(j => LIVE.includes(j.status)).map(fingerprint));
  const jobs = uploads.enqueue(files.map(f => ({ drive: currentDrive(), ...f }))).filter(job => { const key = fingerprint(job); return !waiting.has(key) && waiting.add(key); });
  for (const job of jobs) {
    const found = all[fingerprint(job)];
    if (found && !job.session) job.session = { token: found.token, chunkSize: found.chunkSize, maxChunk: found.maxChunk, total: found.total };
  }
  uploadQueue.jobs.push(...jobs); uploads.pump();
  return jobs.length;
}
