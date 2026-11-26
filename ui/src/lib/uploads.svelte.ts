import { UploadEngine, type UploadJob } from './upload-engine';
import { invalidateDirectory, refreshQuota, toast } from './stores.svelte';
export const uploadQueue = $state({ jobs: [] as UploadJob[] });
export const uploads = new UploadEngine(() => uploadQueue.jobs, job => { const i = uploadQueue.jobs.findIndex(j => j.id === job.id); if (i >= 0) uploadQueue.jobs[i] = { ...job }; }, undefined, undefined, () => { invalidateDirectory(); toast('Upload complete.'); void refreshQuota(); });
export function enqueue(files: { file: File; path: string }[]) { uploadQueue.jobs.push(...uploads.enqueue(files)); uploads.pump(); }
