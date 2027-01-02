<script lang="ts">
  import { api, rawUrl, message, downloadUrl, canDownload, browseUrl, crumbUrl, itemUrl, streamUrl, ApiError } from '../lib/api';
  import PasswordPrompt from '../ui/PasswordPrompt.svelte';
  import ExternalPlayers from '../ui/ExternalPlayers.svelte';
  import FilePreview from '../ui/FilePreview.svelte';
  import FavouriteButton from '../ui/FavouriteButton.svelte';
  import GuestLink from '../ui/GuestLink.svelte';
  import { playerSlot, showInPlayer } from '../lib/player.svelte';
  import { appState, redirect, navigate } from '../lib/stores.svelte';
  import { bytes, date } from '../lib/format';
  import type { DriveFile } from '../../../shared/types';
  import Icon from '../ui/Icon.svelte';
  import CopyButton from '../ui/CopyButton.svelte';
  /** The file's address inside the current drive, as in `/N:/Folder/file.ext?a=view`. */
  let { path: address }: { path: string } = $props();
  let file = $state<DriveFile | null>(null), path = $state(''), locked = $state(false), revision = $state(0), busy = $state(true), error = $state(''), sharing = $state(false);
  // The folder's other files: subtitles for a video, the playlist for audio, the gallery for images.
  let siblings = $state.raw<DriveFile[]>([]);
  $effect(() => {
    if (!file || !/^(video|audio|image)\//.test(file.mimeType)) { siblings = []; return; }
    const parent = appState.breadcrumbs.at(-1), controller = new AbortController();
    const wanted = file.id, options: Record<string, string> = parent?.duplicate ? { id: parent.id } : {};
    (async () => {
      let files: DriveFile[] = [], pageToken: string | undefined = '';
      // In a large folder this file can be on a later page, and the next one on the page after it.
      // shortcut: looks through the first 10 pages, raise it if people play music from folders larger than that.
      for (let page = 0, found = false; pageToken !== undefined && page < 10 && !found; page++) {
        const result = await api.files(parentPath, { ...options, ...(pageToken ? { pageToken } : {}) }, controller.signal);
        if (controller.signal.aborted) return;
        siblings = files = [...files, ...result.files]; pageToken = result.nextPageToken || undefined;
        found = files.findIndex(f => f.id === wanted) >= 0 && files.at(-1)?.id !== wanted;
      }
    })().catch(() => {});
    return () => controller.abort();
  });
  const images = $derived(file?.mimeType.startsWith('image/') ? siblings.filter(f => f.mimeType.startsWith('image/')) : []);
  const imageAt = $derived(images.findIndex(f => f.id === file?.id));
  const showImage = (step: number) => { const next = images[imageAt + step]; if (next) navigate(itemUrl(next)); };
  function galleryKeys(event: KeyboardEvent) {
    const target = event.target as HTMLElement | null;
    if (images.length < 2 || imageAt < 0 || document.querySelector('dialog[open]') || event.ctrlKey || event.metaKey || event.altKey || (target && (/^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName) || target.isContentEditable))) return;
    if (event.key === 'ArrowLeft') showImage(-1); else if (event.key === 'ArrowRight') showImage(1); else return;
    event.preventDefault();
  }
  const parentPath = $derived((path || address).slice(0, (path || address).lastIndexOf('/') + 1) || '/');
  const media = $derived(!!file && (file.mimeType.startsWith('video/') || file.mimeType.startsWith('audio/')));
  // Google Drive Index's export choices for Docs, Sheets and Slides (`?fmt=`).
  const FORMATS: Record<string, string[]> = { 'application/vnd.google-apps.document': ['pdf', 'docx', 'txt'], 'application/vnd.google-apps.spreadsheet': ['pdf', 'xlsx', 'csv'], 'application/vnd.google-apps.presentation': ['pdf', 'pptx'] };
  const formats = $derived(file ? FORMATS[file.mimeType] || [] : []);
  const withFormat = (format: string) => { const url = new URL(downloadUrl(file!), location.origin); url.searchParams.set('fmt', format); return url.origin === location.origin ? url.pathname + url.search : url.href; };
  const workspace = $derived(file?.mimeType.startsWith('application/vnd.google-apps.') && !file.mimeType.endsWith('.folder'));
  // The player outlives this page, so it is told what to play rather than drawn here.
  $effect(() => { if (file && media) showInPlayer(file, siblings, appState.url.searchParams.get('autoplay') === '1'); });
  $effect(() => {
    const current = address, controller = new AbortController(); void revision; file = null; error = ''; locked = false; busy = true;
    api.item(current, appState.url.searchParams.get('id') || '', controller.signal).then(data => { if (controller.signal.aborted) return; if (data.file.mimeType === 'application/vnd.google-apps.folder') { redirect(browseUrl(data.path)); return; } file = data.file; path = data.path; appState.breadcrumbs = data.breadcrumbs; appState.currentPath = data.breadcrumbs.at(-1)?.path || '/'; }).catch(e => { if (controller.signal.aborted) return; if (e instanceof ApiError && e.passwordRequired) locked = true; else error = message(e); }).finally(() => { if (!controller.signal.aborted) busy = false; });
    return () => controller.abort();
  });
</script>
<svelte:window onkeydown={galleryKeys} />
<div class="page"><header class="page-head spread"><div class="preview-heading"><a class="btn btn-link" href={appState.breadcrumbs.length ? crumbUrl(appState.breadcrumbs.at(-1)!) : browseUrl(parentPath)}><Icon name="back" size={16} />Back to folder</a><h1>{file?.name || 'File preview'}</h1></div></header>{#if locked}<PasswordPrompt path={parentPath} onunlock={() => revision++} />{:else if error}<div class="feedback" data-tone="danger" role="alert">{error}</div>{:else if busy}<div class="loading-state" role="status"><span class="spinner"></span>Loading preview…</div>{:else if file}<div class="split preview-split"><section class="panel preview-canvas" aria-label="File preview">{#if media}<div class="player-slot" use:playerSlot></div>{:else}<FilePreview {file} src={rawUrl(file.id)} />{#if images.length > 1 && imageAt >= 0}<div class="cluster playlist-controls"><button class="btn-quiet" type="button" disabled={imageAt <= 0} onclick={() => showImage(-1)} aria-keyshortcuts="ArrowLeft"><Icon name="skip-back" size={16} />Previous</button><span class="small muted numeric">{imageAt + 1} of {images.length}</span><button class="btn-quiet" type="button" disabled={imageAt >= images.length - 1} onclick={() => showImage(1)} aria-keyshortcuts="ArrowRight">Next<Icon name="skip-forward" size={16} /></button></div>{/if}{/if}</section><aside class="panel panel-pad metadata-panel"><h2 class="visually-hidden">About this file</h2>{#if canDownload(file, appState.config)}<a class="btn btn-primary" href={downloadUrl(file)} download><Icon name="download" />{workspace ? 'Download Office copy' : 'Download file'}</a>{#if workspace && formats.length}<div class="export-formats" role="group" aria-label="Download as"><span class="small muted">Download as</span>{#each formats as format (format)}<a class="btn btn-quiet" href={withFormat(format)} download>{format.toUpperCase()}</a>{/each}</div>{/if}{/if}<div class="file-actions">{#if media && canDownload(file, appState.config)}<ExternalPlayers url={streamUrl(file)} name={file.name} />{/if}<CopyButton value={location.origin + itemUrl(file)} label="Copy share link" /><FavouriteButton {file} />{#if appState.config?.admin}<button class="btn-quiet" type="button" onclick={() => sharing = true}><Icon name="guest" size={16} />Create guest link</button>{/if}{#if canDownload(file, appState.config)}<CopyButton value={new URL(downloadUrl(file), location.origin).href} label="Copy direct link" />{/if}</div><dl class="kv"><div><dt>Size</dt><dd class="numeric">{bytes(file.size)}</dd></div><div><dt>Modified</dt><dd class="numeric">{date(file.modifiedTime)}</dd></div><div><dt>Created</dt><dd class="numeric">{date(file.createdTime)}</dd></div><div class="wide"><dt>Type</dt><dd><code>{file.mimeType}</code></dd></div>{#if file.md5Checksum}<div class="wide"><dt>MD5</dt><dd><code>{file.md5Checksum}</code></dd></div>{/if}</dl>{#if canDownload(file, appState.config)}<label class="field"><span>Direct link</span><input class="copy-field" readonly value={new URL(downloadUrl(file), location.origin).href} onclick={(e) => e.currentTarget.select()} /></label>{/if}</aside></div>{/if}</div>
{#if sharing && file}<GuestLink {file} onclose={() => sharing = false} />{/if}
