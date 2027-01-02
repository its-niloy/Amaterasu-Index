<script lang="ts">
  import { api, message } from '../lib/api';
  import { appState } from '../lib/stores.svelte';
  import type { DriveFile } from '../../../shared/types';
  import FileList from '../ui/FileList.svelte';
  import EmptyState from '../ui/EmptyState.svelte';
  let files = $state<DriveFile[]>([]), pageToken = $state(''), incomplete = $state(false), busy = $state(true), error = $state(''), attempt = $state(0);
  const driveName = $derived(appState.config?.drives?.[appState.drive]?.name || appState.config?.rootLabel || 'this drive');
  $effect(() => {
    void appState.drive; void attempt; const controller = new AbortController(); files = []; pageToken = ''; error = ''; busy = true;
    api.recent('', controller.signal).then(page => { files = page.files; pageToken = page.nextPageToken || ''; incomplete = !!page.incomplete; }).catch(e => { if (!controller.signal.aborted) error = message(e); }).finally(() => { if (!controller.signal.aborted) busy = false; });
    return () => controller.abort();
  });
  async function more() { busy = true; error = ''; try { const page = await api.recent(pageToken); files = [...files, ...page.files]; pageToken = page.nextPageToken || ''; } catch (e) { error = message(e); } finally { busy = false; } }
  /** When a file was added is what this page sorts by, so that is the date it shows. */
  const added = $derived(files.map(f => ({ ...f, modifiedTime: f.createdTime || f.modifiedTime })));
</script>
<div class="page"><header class="page-head"><h1>Recently added</h1><p>The newest files anywhere in {driveName}.</p></header>
  <section class="panel file-panel" aria-label="Recently added files">
    {#if incomplete}<p class="feedback" data-tone="warning">This index has more folders than one request can check, so some new files may be missing here.</p>{/if}
    {#if error}<div class="feedback" data-tone="danger" role="alert"><span>{error}</span><button class="btn-quiet" type="button" onclick={() => files.length ? void more() : attempt++}>Retry</button></div>{/if}
    {#if files.length}<FileList files={added} dateLabel="Added" />{:else if busy}<div class="loading-state" role="status"><span class="spinner"></span>Finding the newest files…</div>{:else if !error}<EmptyState title="Nothing here yet" description="Files will appear here when they are added." />{/if}
    {#if pageToken}<div class="load-more"><button class="btn-quiet" type="button" disabled={busy} onclick={more}>{busy ? 'Loading…' : 'Load more files'}</button></div>{/if}
  </section></div>
