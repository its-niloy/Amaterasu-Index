<script lang="ts">
  import { api, message } from '../lib/api';
  import { appState, invalidateDirectory, refreshQuota, toast } from '../lib/stores.svelte';
  import { bytes, date, displayPath } from '../lib/format';
  import { FOLDER_MIME, type DriveFile } from '../../../shared/types';
  import EmptyState from '../ui/EmptyState.svelte';
  import Icon, { fileIcon } from '../ui/Icon.svelte';
  let files = $state.raw<DriveFile[]>([]), pageToken = $state(''), incomplete = $state(false), busy = $state(true), error = $state(''), attempt = $state(0), restoring = $state<string[]>([]);
  const admin = $derived(!!appState.config?.admin), canRestore = $derived(admin && !appState.config?.readOnly);
  const driveName = $derived(appState.config?.drives?.[appState.drive]?.name || appState.config?.rootLabel || 'this drive');
  $effect(() => {
    void appState.drive; void attempt; if (!admin) return;
    const controller = new AbortController(); files = []; pageToken = ''; error = ''; busy = true;
    api.trash('', controller.signal).then(page => { files = page.files; pageToken = page.nextPageToken || ''; incomplete = !!page.incomplete; }).catch(e => { if (!controller.signal.aborted) error = message(e); }).finally(() => { if (!controller.signal.aborted) busy = false; });
    return () => controller.abort();
  });
  async function more() {
    const drive = appState.drive; busy = true; error = '';
    try { const page = await api.trash(pageToken); if (drive === appState.drive) { files = [...files, ...page.files]; pageToken = page.nextPageToken || ''; } } catch (e) { if (drive === appState.drive) error = message(e); } finally { if (drive === appState.drive) busy = false; }
  }
  async function restore(file: DriveFile) {
    restoring = [...restoring, file.id];
    try {
      const [result] = await api.batch('restore', '', [file.id]);
      if (!result.ok) return toast(result.error || 'Drive could not restore this item.', 'info');
      files = files.filter(f => f.id !== file.id); toast(`“${file.name}” restored.`); invalidateDirectory(); void refreshQuota();
    } catch (e) { toast(message(e), 'info'); } finally { restoring = restoring.filter(id => id !== file.id); }
  }
</script>
<div class="page"><header class="page-head"><h1>Trash</h1><p>Files and folders deleted from {driveName}. Google Drive removes them for good after 30 days.</p></header>
  {#if appState.config && !admin}<section class="panel"><EmptyState icon="shield" title="Sign in to see the trash" description="Only administrators can open it."><a class="btn btn-primary" href="/login">Admin sign in</a></EmptyState></section>
  {:else}<section class="panel file-panel" aria-label="Files in the trash">
    {#if incomplete}<p class="feedback" data-tone="warning">This index has more folders than one request can check, so some deleted items may be missing here.</p>{/if}
    {#if error}<div class="feedback" data-tone="danger" role="alert"><span>{error}</span><button class="btn-quiet" type="button" onclick={() => files.length ? void more() : attempt++}>Retry</button></div>{/if}
    {#if files.length}
      <div class="files-list no-select is-guest trash-list">
        <div class="file-columns" aria-hidden="true"><span></span><span>Name</span><span>Size</span><span>Modified</span><span></span></div>
        <ul class="rows" aria-label="Files">{#each files as file (file.id)}
          <li class="row card file-row"><span></span>
            <div class="file-identity"><span class="tile file-tile"><Icon name={fileIcon(file.mimeType, file.name)} size={20} /></span><span class="row-main"><span class="row-title truncate" title={file.name}>{file.name}</span>{#if file.path}<span class="row-note small muted truncate">{file.path === '/' ? driveName : displayPath(file.path).replace(/^\/|\/$/g, '').replaceAll('/', ' › ')}</span>{/if}</span></div>
            <span class="file-size numeric">{file.mimeType === FOLDER_MIME ? 'Folder' : bytes(file.size)}</span><time class="file-date numeric" datetime={file.modifiedTime}>{date(file.modifiedTime)}</time>
            <div class="row-actions">{#if canRestore}<button class="btn-quiet" type="button" disabled={restoring.includes(file.id)} title="Restore" aria-label={'Restore ' + file.name} onclick={() => restore(file)}><Icon name="undo" size={16} /><span>Restore</span></button>{/if}</div>
          </li>{/each}</ul>
      </div>
    {:else if busy}<div class="loading-state" role="status"><span class="spinner"></span>Looking in the trash…</div>
    {:else if !error && !pageToken}<EmptyState icon="trash" title="The trash is empty" description="Files and folders you delete appear here, so you can bring them back." />{/if}
    {#if pageToken}<div class="load-more"><button class="btn-quiet" type="button" disabled={busy} onclick={more}>{busy ? 'Loading…' : 'Load more files'}</button></div>{/if}
  </section>{/if}</div>
<style>
  .trash-list { --actions-width: 7rem; }
  .trash-list .row-actions { opacity: 1; }
  .file-identity:hover .row-title { text-decoration: none; }
  @media (max-width: 40rem) { .row-actions button { min-width: 2.75rem; padding: 0; justify-content: center; } .row-actions span { display: none; } }
</style>
