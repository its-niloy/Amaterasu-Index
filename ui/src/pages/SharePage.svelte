<script lang="ts">
  import { api, ApiError, message, sharedRawUrl, canDownload } from '../lib/api';
  import { appState, navigate } from '../lib/stores.svelte';
  import { bytes, date } from '../lib/format';
  import { FOLDER_MIME, type DriveFile, type SharedItem, type SharedListing } from '../../../shared/types';
  import BrandMark from '../ui/BrandMark.svelte';
  import EmptyState from '../ui/EmptyState.svelte';
  import FileList from '../ui/FileList.svelte';
  import FilePreview from '../ui/FilePreview.svelte';
  import Icon from '../ui/Icon.svelte';
  import VideoPlayer from '../ui/VideoPlayer.svelte';
  /** What someone with a guest link sees: only the shared item, with no way into the rest of the index. */
  let { token }: { token: string } = $props();
  let item = $state.raw<SharedItem | null>(null), listing = $state.raw<SharedListing | null>(null), error = $state(''), busy = $state(true), password = $state(''), wrong = $state(''), attempt = $state(0);
  // `?in=` is the open folder and `?file=` the open file, so Back works as it does in the index.
  const folderId = $derived(appState.url.searchParams.get('in') || ''), fileId = $derived(appState.url.searchParams.get('file') || '');
  const address = (params: Record<string, string>) => { const text = new URLSearchParams(Object.entries(params).filter(([, v]) => v)).toString(); return location.pathname + (text ? '?' + text : ''); };
  const open = (file: DriveFile) => file.mimeType === FOLDER_MIME ? address({ in: file.id }) : address({ in: folderId, file: file.id });
  const raw = (file: DriveFile, download = false) => sharedRawUrl(token, file.id, download);
  const shared = $derived(item?.file), isFolder = $derived(shared?.mimeType === FOLDER_MIME);
  const file = $derived(!shared ? null : isFolder ? listing?.files.find(f => f.id === fileId) ?? null : shared);
  const noteTitle = $derived(appState.config?.siteName || 'Shared with you');
  $effect(() => { void attempt; const controller = new AbortController(); busy = true; error = ''; api.shared(token, controller.signal).then(result => { item = result; if (result.file?.mimeType !== FOLDER_MIME) busy = false; }).catch(e => { if (!controller.signal.aborted) { error = message(e); busy = false; } }); return () => controller.abort(); });
  $effect(() => {
    if (!isFolder) return;
    void attempt; const id = folderId, controller = new AbortController(); busy = true; error = ''; listing = null;
    api.sharedFiles(token, id, '', controller.signal).then(result => { listing = result; }).catch(e => { if (!controller.signal.aborted) error = message(e); }).finally(() => { if (!controller.signal.aborted) busy = false; });
    return () => controller.abort();
  });
  // After a reload, the open file can be further down a long folder.
  $effect(() => { if (fileId && !file && listing?.nextPageToken && !busy && !error) void more(); });
  async function more() { const current = listing; if (!current?.nextPageToken) return; busy = true; try { const next = await api.sharedFiles(token, folderId, current.nextPageToken); if (listing === current) listing = { ...next, files: [...current.files, ...next.files] }; } catch (e) { error = message(e); } finally { busy = false; } }
  async function unlock() { busy = true; wrong = ''; try { await api.sharedUnlock(token, password); password = ''; attempt++; } catch (e) { wrong = e instanceof ApiError ? e.message : message(e); busy = false; } }
</script>
<div class="guest">
  <header class="guest-head"><BrandMark size={30} /><strong class="truncate">{noteTitle}</strong>{#if item}<span class="small muted numeric">Link ends {date(new Date(item.expires).toISOString())}</span>{/if}</header>
  {#if item?.locked}
    <section class="panel login-card password-card" aria-labelledby="guest-title"><span class="tile tile-lg"><Icon name="shield" size={22} /></span><div class="page-head"><h1 id="guest-title">This link has a password</h1><p>Type the password you were given to open it.</p></div>
      {#if wrong}<p class="feedback" data-tone="danger" role="alert">{wrong}</p>{/if}
      <form onsubmit={(e) => { e.preventDefault(); void unlock(); }}><label class="field"><span>Password</span><input type="password" autocomplete="off" required bind:value={password} disabled={busy} /></label><button class="btn-primary" type="submit" disabled={busy || !password}>{busy ? 'Checking…' : 'Open'}</button></form></section>
  {:else if error && !item}<section class="panel"><EmptyState icon="link" title="This link doesn’t work" description={error} /></section>
  {:else}
    {#if listing && (file || listing.breadcrumbs.length > 1)}<nav class="breadcrumbs" aria-label="Folder breadcrumb">{#each listing.breadcrumbs as crumb, i (crumb.id)}{#if i}<Icon name="chevron" size={14} class="crumb-sep" />{/if}<a class="crumb truncate" href={address({ in: i ? crumb.id : '' })} aria-current={i === listing.breadcrumbs.length - 1 && !file ? 'page' : undefined}>{crumb.name}</a>{/each}</nav>{/if}
    {#if file}
      <header class="page-head spread"><div><h1>{file.name}</h1><p class="numeric">{bytes(file.size)}{file.modifiedTime ? ', changed ' + date(file.modifiedTime) : ''}</p></div><div class="cluster">{#if isFolder}<button class="btn-quiet" type="button" onclick={() => navigate(address({ in: folderId }))}><Icon name="back" size={16} />Back to folder</button>{/if}{#if canDownload(file, appState.config)}<a class="btn btn-primary" href={raw(file, true)} download><Icon name="download" />Download</a>{/if}</div></header>
      <section class="panel preview-canvas" aria-label="File preview">{#key file.id}{#if file.mimeType.startsWith('video/')}<VideoPlayer {file} src={raw(file)} download={canDownload(file, appState.config) ? raw(file, true) : null} />{:else if file.mimeType.startsWith('audio/')}<div class="audio-preview"><span class="tile tile-lg"><Icon name="music" size={40} /></span><audio controls preload="metadata" src={raw(file)}></audio></div>{:else}<FilePreview {file} src={raw(file)} />{/if}{/key}</section>
    {:else if fileId && listing && !listing.nextPageToken && !busy}<section class="panel"><EmptyState icon="file" title="File not found" description="It may have been moved out of this shared folder."><a class="btn btn-primary" href={address({ in: folderId })}>Open the folder</a></EmptyState></section>
    {:else}
      {#if listing}<header class="page-head"><h1>{listing.breadcrumbs.at(-1)?.name}</h1></header>{/if}
      {#if error}<div class="feedback" data-tone="danger" role="alert"><span>{error}</span><button class="btn-quiet" type="button" onclick={() => attempt++}>Retry</button></div>{/if}
      <section class="panel file-panel" aria-label="Shared files">{#if listing?.files.length}<FileList files={listing.files} guest={{ open, download: file => raw(file, true) }} />{:else if busy}<div class="loading-state" role="status"><span class="spinner"></span>Opening…</div>{:else if listing}<EmptyState title="This folder is empty" />{/if}{#if listing?.nextPageToken}<div class="load-more"><button class="btn-quiet" type="button" disabled={busy} onclick={more}>{busy ? 'Loading…' : 'Load more files'}</button></div>{/if}</section>
    {/if}
  {/if}
</div>
<style>
  .guest { width: min(100%, 72rem); margin: 0 auto; display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--space-5); align-content: start; }
  .guest-head { display: flex; align-items: center; gap: var(--space-3); padding-bottom: var(--space-4); border-bottom: 1px solid var(--line); }
  .guest-head strong { min-width: 0; }
  .guest-head span { margin-left: auto; flex-shrink: 0; }
  .breadcrumbs { order: 0; flex-wrap: wrap; }
</style>
