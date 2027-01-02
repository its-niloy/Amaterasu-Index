<script lang="ts">
  import { displayPath } from '../lib/format';
  import { appState, toast } from '../lib/stores.svelte';
  import { uploadQueue, uploads, enqueue } from '../lib/uploads.svelte';
  import { linkFile, linkOf } from '../lib/upload-engine';
  import { api, message, currentDrive, rememberFolder } from '../lib/api';
  import { bytes, duration } from '../lib/format';
  import { START_CHUNK } from '../../../shared/types';
  import Dropzone from '../ui/Dropzone.svelte';
  import Progress from '../ui/Progress.svelte';
  import Icon from '../ui/Icon.svelte';
  import EmptyState from '../ui/EmptyState.svelte';
  import Modal from '../ui/Modal.svelte';
  import FolderPicker from '../ui/FolderPicker.svelte';
  let preparing = $state(false), error = $state(''), destination = $state(appState.url.searchParams.get('path') || appState.currentPath), picking = $state(false);
  // The address names the exact folder when another one beside it has the same name.
  const folderId = appState.url.searchParams.get('id'); if (folderId) rememberFolder(appState.url.searchParams.get('path') || '/', folderId);
  const allowed = $derived(!!appState.config?.admin && !appState.config.readOnly);
  const totals = $derived({ size: uploadQueue.jobs.reduce((sum, job) => sum + job.file.size, 0), sent: uploadQueue.jobs.reduce((sum, job) => sum + job.sent, 0), speed: uploadQueue.jobs.reduce((sum, job) => sum + (job.status === 'uploading' ? job.speed : 0), 0), done: uploadQueue.jobs.filter(job => job.status === 'done').length });
  function groups<T, K>(items: T[], key: (item: T) => K) { const map = new Map<K, T[]>(); for (const item of items) { const k = key(item), list = map.get(k); if (list) list.push(item); else map.set(k, [item]); } return map; }
  async function add(files: File[], skipped: string[] = []) {
    if (!allowed || preparing) return; preparing = true; error = '';
    // Browsing elsewhere while folders are prepared must not move the rest of the upload to another drive.
    const drive = currentDrive(), made = new Map([['', destination]]); let accepted = 0;
    const depth = (folder: string) => folder.split('/').length, parent = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf('/')));
    const inFolders = groups(files, file => parent((file as File & { relativePath?: string }).relativePath || file.webkitRelativePath || file.name));
    const folders = new Set(['']); for (let folder of inFolders.keys()) for (; folder; folder = parent(folder)) folders.add(folder);
    try {
      // Parents first. Folders side by side are made a few at a time, and their files start as soon as they exist.
      const levels = groups([...folders].sort((a, b) => depth(a) - depth(b)), folder => folder ? depth(folder) : 0);
      for (const level of levels.values()) for (let i = 0; i < level.length; i += 4) await Promise.all(level.slice(i, i + 4).map(async folder => {
        if (folder) {
          const above = made.get(parent(folder))!, { folder: saved } = await api.folder(above, folder.slice(folder.lastIndexOf('/') + 1), true, drive), path = above + encodeURIComponent(saved.name) + '/';
          made.set(folder, path); rememberFolder(path, saved.id, drive);
        }
        accepted += enqueue((inFolders.get(folder) || []).map(file => ({ file, path: made.get(folder)!, drive })));
      }));
      if (skipped.length) error = `${skipped.length} ${skipped.length === 1 ? 'item' : 'items'} could not be read and ${skipped.length === 1 ? 'was' : 'were'} skipped: ${skipped.slice(0, 5).join(', ')}${skipped.length > 5 ? '…' : ''}`;
      if (accepted) toast(`${accepted} ${accepted === 1 ? 'file' : 'files'} added to the upload queue.`, 'info');
    } catch (e) { error = `${message(e)} ${accepted} files were queued. Retry the remaining files.`; } finally { preparing = false; }
  }
  let address = $state(''), linking = $state(false), linkError = $state('');
  async function addLink() {
    if (linking || !address.trim()) return; linking = true; linkError = '';
    const drive = currentDrive(), path = destination, link = address.trim();
    try { const { name, ...session } = await api.uploadLink(link, path, undefined, drive); enqueue([{ file: linkFile(link, name, session.total), path, drive, session }]); address = ''; toast(`“${name}” added to the upload queue.`, 'info'); }
    catch (e) { linkError = message(e); } finally { linking = false; }
  }
  function retry(id: string) { const job = uploadQueue.jobs.find(j => j.id === id); if (!job) return; if (job.status === 'error') { enqueue([{ file: job.file, path: job.path, drive: job.drive }]); uploadQueue.jobs = uploadQueue.jobs.filter(j => j.id !== id); } else uploads.resume(job); }
</script>
<div class="page"><header class="page-head spread"><div><h1>Uploads</h1><p>Send files to Drive. Keep this tab open while uploads are running; if it closes, add the same files to the same folder to continue.</p></div>{#if uploadQueue.jobs.some(j => j.status === 'done' || j.status === 'cancelled')}<button class="btn-quiet" type="button" onclick={() => uploadQueue.jobs = uploadQueue.jobs.filter(j => !['done', 'cancelled'].includes(j.status) || !!j.error)}>Clear completed</button>{/if}</header>{#if !allowed}<section class="panel"><EmptyState icon="shield" title={appState.config?.readOnly ? 'This index is read only' : 'Sign in to upload'} description={appState.config?.readOnly ? 'Uploads require a Drive connection with write access.' : 'An administrator session is required to add files.'}><a class="btn btn-primary" href="/login">Admin sign in</a></EmptyState></section>{:else}<section class="panel panel-pad"><div class="spread destination-bar"><div><h2>Upload destination</h2><p class="small">{destination === '/' ? appState.config?.drives?.[appState.drive]?.name || appState.config?.rootLabel || 'My Drive' : displayPath(destination)}</p></div><button class="btn-quiet" type="button" onclick={() => picking = true} disabled={preparing}><Icon name="folder" />Choose folder</button></div><Dropzone onfiles={add} disabled={preparing} /><form class="link-upload" onsubmit={(e) => { e.preventDefault(); void addLink(); }}><label class="field" for="upload-link"><span>Or upload from a link</span></label><div class="cluster"><input id="upload-link" type="url" inputmode="url" placeholder="https://example.com/file.zip" aria-describedby="upload-link-note" bind:value={address} disabled={linking} /><button class="btn-quiet" type="submit" disabled={linking || !address.trim()}><Icon name="link" size={16} />{linking ? 'Checking…' : 'Add link'}</button></div><p class="small muted" id="upload-link-note">The file goes straight from the website to Drive. Use the address of the file itself, not of a page about it.</p>{#if linkError}<p class="feedback" data-tone="danger" role="alert">{linkError}</p>{/if}</form>{#if preparing}<p role="status" class="muted">Preparing folder structure and queueing files…</p>{/if}</section>{/if}{#if error}<p class="feedback" data-tone="danger" role="alert">{error}</p>{/if}{#if appState.config?.admin && uploadQueue.jobs.length}<section class="panel panel-pad upload-summary"><div class="spread"><h2>Transfer queue</h2><span class="pill numeric">{totals.done} / {uploadQueue.jobs.length} complete</span></div><Progress value={totals.size ? totals.sent / totals.size * 100 : totals.done ? 100 : 0} label="Total transfer progress" /><div class="spread small numeric"><span>{bytes(totals.sent)} / {bytes(totals.size)}</span><span>{totals.speed > 0 ? bytes(totals.speed) + '/s · ' + duration((totals.size - totals.sent) / totals.speed) + ' remaining' : 'No active transfer'}</span></div></section><ul class="rows upload-jobs">{#each uploadQueue.jobs as job (job.id)}<li class="panel panel-pad upload-job"><div class="spread"><div class="cluster grow"><span class="tile"><Icon name={job.status === 'done' ? 'check' : linkOf(job.file) ? 'link' : 'file'} /></span><div class="row-main"><strong class="truncate" title={job.file.name}>{job.file.name}</strong><span class="small muted truncate">{displayPath(job.path)}</span></div></div><span class="pill" class:success-text={job.status === 'done'} class:warning-text={job.status === 'paused'}>{job.status === 'uploading' ? 'Uploading' : job.status === 'done' ? 'Complete' : job.status === 'queued' ? 'Queued' : job.status === 'paused' ? 'Paused' : job.status === 'cancelled' ? 'Cancelled' : 'Needs attention'}</span></div><Progress value={job.file.size ? job.sent / job.file.size * 100 : job.status === 'done' ? 100 : 0} label={'Upload progress for ' + job.file.name} /><div class="spread small numeric"><span>{bytes(job.sent)} / {bytes(job.file.size)} · {job.file.size ? Math.floor(job.sent / job.file.size * 100) : job.status === 'done' ? 100 : 0}%</span><span>{bytes(job.chunkSize || START_CHUNK)} chunks{job.speed > 0 ? ' · ' + bytes(job.speed) + '/s · ' + duration((job.file.size - job.sent) / job.speed) + ' left' : ''}</span></div>{#if job.error}<p class="feedback" data-tone="danger" role="alert">{job.error}</p>{/if}<div class="cluster job-actions">{#if job.status === 'uploading' || job.status === 'queued'}<button class="btn-quiet" type="button" onclick={() => uploads.pause(job)}><Icon name="pause" size={16} />Pause</button>{:else if job.status === 'paused' || job.status === 'error'}<button class="btn-quiet" type="button" disabled={!allowed} onclick={() => retry(job.id)}><Icon name="play" size={16} />{job.status === 'error' ? 'Restart' : 'Resume'}</button>{/if}{#if !['done', 'cancelled'].includes(job.status)}<button class="btn-danger" type="button" onclick={() => uploads.cancel(job)}><Icon name="x" size={16} />Cancel</button>{:else if job.status === 'cancelled' && job.error}<button class="btn-quiet" type="button" onclick={() => uploads.cancel(job)}>Retry cancellation</button>{/if}</div></li>{/each}</ul>{:else if allowed}<p class="muted small">Your queue is empty. Large files go in parts of up to 95 MiB, and continue by themselves after a dropped connection.</p>{/if}</div>
{#if picking}<Modal title="Upload destination" onclose={() => picking = false}><FolderPicker bind:value={destination} />{#snippet actions()}<button class="btn-primary" type="button" onclick={() => picking = false}>Use this folder</button>{/snippet}</Modal>{/if}
