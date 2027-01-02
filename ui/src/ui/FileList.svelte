<script lang="ts">
  import { untrack } from 'svelte';
  import type { DriveFile } from '../../../shared/types';
  import { FOLDER_MIME } from '../../../shared/types';
  import Icon, { fileIcon } from './Icon.svelte';
  import CopyButton from './CopyButton.svelte';
  import FileActions from './FileActions.svelte';
  import DeleteSelection from './DeleteSelection.svelte';
  import { selectRange } from '../lib/selection';
  import Checkbox from './Checkbox.svelte';
  import FavouriteButton from './FavouriteButton.svelte';
  import { bytes, date } from '../lib/format';
  import { itemUrl, downloadUrl, canDownload } from '../lib/api';
  import { appState } from '../lib/stores.svelte';
  let { files, grid = false, selected = $bindable([]), ondeleted, onmanage, manageable = false, sort = '', dir = 'asc', onsort, onmovedrop, cut = [], dateLabel = 'Modified', guest }: { files: DriveFile[]; dateLabel?: string; /** Addresses inside a guest link, which has none of the index's own actions. */ guest?: { open: (file: DriveFile) => string; download: (file: DriveFile) => string }; cut?: string[]; grid?: boolean; selected?: string[]; ondeleted?: (ids: string[], removed: boolean) => void; onmanage?: (action: 'rename' | 'move' | 'trash', file: DriveFile) => void; manageable?: boolean; sort?: string; dir?: string; onsort?: (field: string) => void; onmovedrop?: (ids: string[], folder: DriveFile) => void } = $props();
  let anchor: string | undefined;
  let hidden = $state<string[]>([]);
  const visible = $derived(files.filter(file => !hidden.includes(file.id)));
  $effect(() => {
    void appState.url.href;
    void appState.drive;
    untrack(() => { selected = []; anchor = undefined; hidden = []; });
  });
  function toggle(id: string) {
    anchor = id;
    selected = selected.includes(id) ? selected.filter(value => value !== id) : [...selected, id];
  }
  function modifiedClick(event: MouseEvent, id: string) {
    if (guest || !(event.ctrlKey || event.metaKey || event.shiftKey)) return;
    event.preventDefault();
    const previous = selected.length ? anchor : undefined;
    selected = selectRange(selected.filter(value => visible.some(file => file.id === value)), visible.map(file => file.id), previous, id, event);
    if (!event.shiftKey || !previous) anchor = id;
  }
  function deleted(ids: string[], removed: boolean) {
    hidden = removed ? [...hidden, ...ids] : hidden.filter(id => !ids.includes(id));
    if (removed) selected = selected.filter(id => !ids.includes(id));
    ondeleted?.(ids, removed);
  }
  const picked = $derived(new Set(selected));
  const DRAG = 'application/x-amaterasu-ids';
  let dropTarget = $state('');
  function dropped(event: DragEvent, folder: DriveFile) {
    const raw = event.dataTransfer?.getData(DRAG); dropTarget = '';
    if (!raw) return; event.preventDefault();
    const ids = (JSON.parse(raw) as string[]).filter(id => id !== folder.id);
    if (ids.length) onmovedrop?.(ids, folder);
  }
  const showSize = $derived(appState.config?.display?.showSizes !== false), showDate = $derived(appState.config?.display?.showModified !== false);
</script>
{#if !guest}
  <DeleteSelection files={visible.filter(file => picked.has(file.id))} onchange={deleted} />
{/if}
<div class:files-grid={grid} class:files-list={!grid} class:can-manage={manageable} class:is-guest={!!guest} class:no-select={!!guest} class:no-size={!showSize} class:no-date={!showDate}>
  {#if !grid}<div class="file-columns" aria-hidden={!onsort}><span></span>{#each [['name', 'Name'], ...(showSize ? [['size', 'Size']] : []), ...(showDate ? [['modifiedTime', dateLabel]] : [])] as [field, label] (field)}{#if onsort}<button type="button" class="column-sort" class:active={sort === field} aria-label={'Sort by ' + label.toLowerCase() + (sort === field ? (dir === 'asc' ? ', now ascending' : ', now descending') : '')} onclick={() => onsort?.(field)}>{label}{#if sort === field}<span aria-hidden="true">{dir === 'asc' ? '↑' : '↓'}</span>{/if}</button>{:else}<span>{label}</span>{/if}{/each}<span>Actions</span></div>{/if}
  <ul class="rows" aria-label="Files">
    {#each visible as file (file.id)}
      {@const folder = file.mimeType === FOLDER_MIME}
      {@const href = guest ? guest.open(file) : itemUrl(file)}
      <li class="row card file-row" class:is-selected={picked.has(file.id)} class:drop-target={dropTarget === file.id} class:is-cut={cut.includes(file.id)} draggable={!!onmovedrop}
        ondragstart={(e) => { if (!onmovedrop || !e.dataTransfer) return; e.dataTransfer.setData(DRAG, JSON.stringify(selected.includes(file.id) ? selected : [file.id])); e.dataTransfer.effectAllowed = 'move'; }}
        ondragover={(e) => { if (folder && onmovedrop && e.dataTransfer?.types.includes(DRAG)) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; dropTarget = file.id; } }}
        ondragleave={(e) => { if (dropTarget === file.id && !e.currentTarget.contains(e.relatedTarget as Node)) dropTarget = ''; }}
        ondragend={() => dropTarget = ''}
        ondrop={(e) => { if (folder && onmovedrop) dropped(e, file); }}>
        {#if !guest}<Checkbox class="file-select" label={'Select ' + file.name} checked={picked.has(file.id)} onchange={() => toggle(file.id)} />{:else}<span class="check-spacer"></span>{/if}
        <a class="file-identity" {href} onclick={(event) => modifiedClick(event, file.id)}><span class="tile file-tile">{#if grid && file.mimeType.startsWith('image/')}<img src={'/api/thumb/' + file.id} alt="" loading="lazy" onerror={(e) => (e.currentTarget as HTMLImageElement).style.display = 'none'} />{/if}<Icon name={fileIcon(file.mimeType, file.name)} size={grid ? 30 : 20} /></span><span class="row-main"><span class="row-title truncate" title={file.name}>{#if file.targetId}<Icon name="shortcut" size={14} class="shortcut-mark" /><span class="visually-hidden">Shortcut to </span>{/if}{file.name}</span>{#if grid}<span class="row-note">{folder ? 'Folder' : showSize ? bytes(file.size) : ''}</span>{/if}</span></a>
        {#if showSize}<span class="file-size numeric">{folder ? bytes(file.folderSize) : bytes(file.size)}</span>{/if}{#if showDate}<time class="file-date numeric" datetime={file.modifiedTime}>{date(file.modifiedTime)}</time>{/if}
        {#if !guest}<FileActions {file} {manageable} {onmanage} />{/if}
        <div class="row-actions"><a class="btn btn-icon" {href} title={folder ? 'Open folder' : 'Preview file'} aria-label={(folder ? 'Open ' : 'Preview ') + file.name}><Icon name={folder ? 'chevron' : 'eye'} size={16} /></a>{#if canDownload(file, appState.config)}<a class="btn btn-icon" href={guest ? guest.download(file) : downloadUrl(file)} download title="Download" aria-label={'Download ' + file.name}><Icon name="download" size={16} /></a>{/if}{#if !guest}<CopyButton compact value={location.origin + href} label={'Copy share link for ' + file.name} /><FavouriteButton compact {file} />{/if}{#if manageable && onmanage}{#if file.capabilities?.canRename !== false}<button class="btn-icon" type="button" title="Rename" aria-label={'Rename ' + file.name} onclick={() => onmanage?.('rename', file)}><Icon name="pencil" size={16} /></button>{/if}<button class="btn-icon" type="button" title="Move" aria-label={'Move ' + file.name} onclick={() => onmanage?.('move', file)}><Icon name="move" size={16} /></button><button class="btn-icon danger-text" type="button" title="Move to trash" aria-label={'Move ' + file.name + ' to trash'} onclick={() => onmanage?.('trash', file)}><Icon name="trash" size={16} /></button>{/if}</div>
      </li>
    {/each}
  </ul>
</div>
