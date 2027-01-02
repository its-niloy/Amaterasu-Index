<script lang="ts">
  import { api, message } from '../lib/api';
  import { appState, invalidateDirectory, refreshQuota, toast } from '../lib/stores.svelte';
  import { bytes, date, displayPath } from '../lib/format';
  import { FOLDER_MIME, type DriveFile } from '../../../shared/types';
  import { onDestroy } from 'svelte';
  import DeleteSelection from '../ui/DeleteSelection.svelte';
  import { selectRange } from '../lib/selection';
  import Modal from '../ui/Modal.svelte';
  import EmptyState from '../ui/EmptyState.svelte';
  import Icon, { fileIcon } from '../ui/Icon.svelte';
  let files = $state.raw<DriveFile[]>([]), pageToken = $state(''), incomplete = $state(false), busy = $state(true), error = $state(''), attempt = $state(0), restoring = $state<string[]>([]);
  let selected = $state<string[]>([]);
  let anchor: string | undefined;
  function select(event: MouseEvent, id: string) {
    selected = selectRange(selected, files.map(file => file.id), selected.length ? anchor : undefined, id, event);
    if (!event.shiftKey || !anchor) anchor = id;
  }
  const admin = $derived(!!appState.config?.admin), canRestore = $derived(admin && !appState.config?.readOnly);
  const driveName = $derived(appState.config?.drives?.[appState.drive]?.name || appState.config?.rootLabel || 'this drive');
  $effect(() => {
    void appState.drive; void attempt; if (!admin) return;
    const controller = new AbortController(); files = []; selected = []; pageToken = ''; error = ''; busy = true;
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
  /** What emptying would delete: null while it is being counted. */
  let ours = $state<{ count: number; more: boolean } | null>(null);
  async function ask() {
    asking = true; ours = null; emptyError = '';
    try { const page = await api.trash('', undefined, true); ours = { count: page.files.length, more: !!page.nextPageToken }; } catch (e) { emptyError = message(e); }
  }
  let asking = $state(false), emptying = $state(false), erased = $state(0), emptyError = $state(''), stopped = false;
  onDestroy(() => { stopped = true; });
  function close() { if (emptying) stopped = true; else asking = false; }
  async function empty() {
    // Leaving the page or switching drives ends this, so it can never go on in a trash nobody agreed to empty.
    const drive = appState.drive, ended = () => stopped || appState.drive !== drive, settled = new Set<string>(), refused: string[] = [];
    emptying = true; stopped = false; emptyError = ''; erased = 0; let token = '';
    try {
      while (!ended()) {
        const page = await api.trash(token, undefined, true), ids = page.files.map(f => f.id).filter(id => !settled.has(id));
        if (!ids.length) { if (!page.nextPageToken) break; token = page.nextPageToken; continue; }
        for (let i = 0; i < ids.length && !ended(); i += 12) {
          const results = await api.batch('erase', '', ids.slice(i, i + 12), undefined, '', '', drive), done = results.filter(r => r.ok);
          // A clear refusal won't change. Anything else, such as a rate limit, may work when the list is read again.
          for (const r of results) if (r.ok || (r.status! >= 400 && r.status! < 500 && r.status !== 429)) { settled.add(r.id); if (!r.ok && r.status !== 404) refused.push(r.error || ''); }
          const unsettled = results.find(r => !settled.has(r.id)); if (!done.length && unsettled) throw new Error(unsettled.error);
          erased += done.length; files = files.filter(f => !done.some(r => r.id === f.id));
        }
        token = '';
      }
      if (refused.length) emptyError = `${refused.length === 1 ? 'One item was' : refused.length + ' items were'} kept. ${refused[0]}`;
    } catch (e) { emptyError = message(e); }
    emptying = false; void refreshQuota();
    if (appState.drive !== drive) { asking = false; return; }
    if (emptyError) { ours = null; return; }
    asking = false; toast(stopped ? `Stopped. ${erased} deleted for good.` : `${erased} ${erased === 1 ? 'item' : 'items'} deleted for good.`, stopped ? 'info' : 'success'); attempt++;
  }
</script>
{#if canRestore && !emptying}
  <DeleteSelection trashed files={files.filter(file => selected.includes(file.id))} onchange={(ids) => {
    files = files.filter(file => !ids.includes(file.id));
    selected = selected.filter(id => !ids.includes(id));
    attempt++;
  }} />
{/if}
<div class="page"><header class="page-head spread"><div><h1>Trash</h1><p>Files and folders deleted from {driveName}. Google Drive removes them for good after 30 days.</p></div>{#if canRestore && files.length}<div class="cluster"><button class="btn-danger-quiet" type="button" onclick={ask}><Icon name="trash" size={16} />Empty trash</button></div>{/if}</header>
  {#if appState.config && !admin}<section class="panel"><EmptyState icon="shield" title="Sign in to see the trash" description="Only administrators can open it."><a class="btn btn-primary" href="/login">Admin sign in</a></EmptyState></section>
  {:else}<section class="panel file-panel" aria-label="Files in the trash">
    {#if incomplete}<p class="feedback" data-tone="warning">This index has more folders than one request can check, so some deleted items may be missing here.</p>{/if}
    {#if error}<div class="feedback" data-tone="danger" role="alert"><span>{error}</span><button class="btn-quiet" type="button" onclick={() => files.length ? void more() : attempt++}>Retry</button></div>{/if}
    {#if files.length}
      <div class="files-list no-select is-guest trash-list">
        <div class="file-columns" aria-hidden="true"><span></span><span>Name</span><span>Size</span><span>Modified</span><span></span></div>
        <ul class="rows" aria-label="Files">{#each files as file (file.id)}
          <li class="row card file-row" class:is-selected={selected.includes(file.id)}><span></span>
            <button type="button" class="file-identity trash-identity" aria-pressed={selected.includes(file.id)} onclick={(event) => select(event, file.id)}><span class="tile file-tile"><Icon name={fileIcon(file.mimeType, file.name)} size={20} /></span><span class="row-main"><span class="row-title truncate" title={file.name}>{file.name}</span>{#if file.path || file.deletedHere}<span class="row-note small muted truncate">{[file.path === '/' ? driveName : displayPath(file.path || '').replace(/^\/|\/$/g, '').replaceAll('/', ' › '), file.deletedHere ? 'deleted in this index' : ''].filter(Boolean).join(' · ')}</span>{/if}</span></button>
            <span class="file-size numeric">{file.mimeType === FOLDER_MIME ? 'Folder' : bytes(file.size)}</span><time class="file-date numeric" datetime={file.modifiedTime}>{date(file.modifiedTime)}</time>
            <div class="row-actions">{#if canRestore}<button class="btn-quiet" type="button" disabled={restoring.includes(file.id)} title="Restore" aria-label={'Restore ' + file.name} onclick={() => restore(file)}><Icon name="undo" size={16} /><span>Restore</span></button>{/if}</div>
          </li>{/each}</ul>
      </div>
    {:else if busy}<div class="loading-state" role="status"><span class="spinner"></span>Looking in the trash…</div>
    {:else if !error && !pageToken}<EmptyState icon="trash" title="The trash is empty" description="Files and folders you delete appear here, so you can bring them back." />{/if}
    {#if pageToken}<div class="load-more"><button class="btn-quiet" type="button" disabled={busy} onclick={more}>{busy ? 'Loading…' : 'Load more files'}</button></div>{/if}
  </section>{/if}</div>
{#if asking}
  <Modal title="Empty trash" onclose={close}>
    <p>{#if emptying}<span role="status">{erased} deleted so far…</span>{:else if ours && !ours.count && !ours.more}Nothing in the trash of {driveName} was deleted through this index.{:else if ours}<strong>{ours.more ? 'More than ' : ''}{ours.count} {ours.count === 1 ? 'item' : 'items'}</strong> deleted through this index will be gone for good, and folders go with everything in them. Nobody can bring them back.{:else if !emptyError}<span role="status">Counting what was deleted through this index…</span>{/if}</p>
    <p class="small muted">Files deleted in Google Drive itself stay in the trash.</p>
    {#if emptyError}<p class="feedback" data-tone="danger" role="alert">{emptyError}</p>{/if}
    {#snippet actions()}<button class="btn-quiet" type="button" onclick={close}>{emptying ? 'Stop' : 'Cancel'}</button><button class="btn-danger" type="button" disabled={emptying || !ours || (!ours.count && !ours.more)} onclick={empty}>{emptying ? 'Deleting…' : 'Delete for good'}</button>{/snippet}
  </Modal>
{/if}
<style>
  .trash-list { --actions-width: 7rem; }
  .trash-identity { border: 0; background: transparent; color: inherit; text-align: left; font: inherit; }
  .trash-list .row-actions { opacity: 1; }
  .file-identity:hover .row-title { text-decoration: none; }
  @media (max-width: 40rem) { .row-actions button { min-width: 2.75rem; padding: 0; justify-content: center; } .row-actions span { display: none; } }
</style>
