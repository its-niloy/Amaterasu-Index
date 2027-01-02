<script lang="ts">
  import { FOLDER_MIME, type DriveFile } from '../../../shared/types';
  import { api, message } from '../lib/api';
  import { appState, invalidateDirectory, refreshQuota, toast } from '../lib/stores.svelte';
  import { offerUndo } from '../lib/undo';
  import Modal from './Modal.svelte';

  let { files, trashed = false, onchange }: { files: DriveFile[]; trashed?: boolean; onchange: (ids: string[], removed: boolean) => void } = $props();
  let pending = $state.raw<{ files: DriveFile[]; drive: number; permanent: boolean; url: string } | null>(null);
  let busy = $state(false);

  function keys(event: KeyboardEvent) {
    if (event.defaultPrevented || event.repeat || event.isComposing || !['Delete', '#'].includes(event.key) || event.ctrlKey || event.metaKey || event.altKey) return;
    if ((event.target as Element | null)?.closest?.('input:not([type=checkbox]), textarea, select, [contenteditable], [role=textbox]') || document.querySelector('dialog[open]')) return;
    if (!appState.config?.admin || appState.config.readOnly || !files.length || (trashed && !event.shiftKey)) return;
    event.preventDefault();
    const eligible = trashed ? files.filter(file => file.deletedHere) : files;
    if (!eligible.length) {
      toast('Select items deleted through this index to permanently delete them.', 'info');
      return;
    }
    pending = { files: [...eligible], drive: appState.drive, permanent: event.shiftKey, url: appState.url.href };
  }

  async function remove() {
    const request = pending;
    if (!request || busy || request.url !== appState.url.href || request.drive !== appState.drive) return;
    busy = true;
    try {
      // Process folders after files so a selected child does not fail after its parent disappears.
      const groups = new Map<number, string[]>();
      for (const file of [...request.files].sort((a, b) => Number(a.mimeType === FOLDER_MIME) - Number(b.mimeType === FOLDER_MIME))) {
        const drive = file.drive ?? request.drive;
        const ids = groups.get(drive) || [];
        if (!groups.has(drive)) groups.set(drive, ids);
        ids.push(file.id);
      }
      for (const [drive, ids] of groups) {
        const results = await api.batch(request.permanent ? (trashed ? 'erase' : 'erase-live') : 'trash', '', ids, undefined, '', '', drive);
        const done = results.filter(result => result.ok).map(result => result.id);
        if (done.length) {
          const label = `${done.length} ${done.length === 1 ? 'item' : 'items'}`;
          if (request.permanent) toast(`${label} permanently deleted.`);
          else offerUndo(`${label} moved to Trash.`, { path: '', folderId: '', drive }, done, () => onchange(done, false));
          onchange(done, true);
          invalidateDirectory();
          void refreshQuota();
        }
        const errors = results.filter(result => !result.ok);
        if (errors.length) toast(errors.map(result => result.error).join(' '), 'info');
      }
    } catch (error) {
      toast(message(error), 'info');
    } finally {
      busy = false;
      pending = null;
    }
  }
</script>

<svelte:window onkeydown={keys} />

{#if pending && pending.url === appState.url.href && pending.drive === appState.drive}
  {@const permanent = pending.permanent}
  <Modal title={pending.permanent ? 'Permanently delete' : 'Move to Trash'} onclose={() => { if (!busy) pending = null; }}>
    <p>{pending.files.length === 1 ? `“${pending.files[0].name}”` : `${pending.files.length} selected items`} {pending.permanent ? 'will be permanently deleted. This cannot be undone.' : 'will move to Google Drive’s Trash.'}</p>
    {#if pending.files.some(file => file.mimeType === FOLDER_MIME)}<p>Selected folders will go with everything inside them.</p>{/if}
    {#snippet actions()}
      <button class="btn-quiet" type="button" disabled={busy} onclick={() => pending = null}>Cancel</button>
      <button class="btn-danger" type="button" disabled={busy} onclick={remove}>{busy ? 'Working…' : permanent ? 'Delete permanently' : 'Move to Trash'}</button>
    {/snippet}
  </Modal>
{/if}
