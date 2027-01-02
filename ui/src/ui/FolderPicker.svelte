<script lang="ts">
  import { displayPath } from '../lib/format';
  import Icon from './Icon.svelte';
  import { api, message, rememberFolder, knownFolder } from '../lib/api';
  import { appState } from '../lib/stores.svelte';
  import type { DriveFile, Listing } from '../../../shared/types';
  import { FOLDER_MIME } from '../../../shared/types';
  let { value = $bindable('/'), excluded = [] }: { value?: string; excluded?: string[] } = $props();
  // The folder being shown; `value` is the chosen destination, this folder or one of its subfolders.
  // svelte-ignore state_referenced_locally
  let browse = $state.raw({ path: value, id: knownFolder(value) }), chosen = $state('');
  let listing = $state<Listing | null>(null), error = $state(''), busy = $state(false), pageToken = $state('');
  $effect(() => { const { path, id } = browse; const controller = new AbortController(); busy = true; error = ''; listing = null; api.files(path, { sizes: 'false', ...(id ? { id } : {}) }, controller.signal).then(data => { if (!controller.signal.aborted) { listing = data; rememberFolder(data.path, data.folder.id); pageToken = data.nextPageToken || ''; } }).catch(e => { if (!controller.signal.aborted) error = message(e); }).finally(() => { if (!controller.signal.aborted) busy = false; }); return () => controller.abort(); });
  async function more() { busy = true; error = ''; const original = listing, at = browse; let current = original; try { const data = await api.files(at.path, { sizes: 'false', pageToken, ...(at.id ? { id: at.id } : {}) }); if (browse === at && listing === original && original) { listing = { ...original, files: [...original.files, ...data.files] }; current = listing; pageToken = data.nextPageToken || ''; } } catch (e) { if (browse === at && listing === original) error = message(e); } finally { if (browse === at && listing === current) busy = false; } }
  // Two folders can share a name, so the choice is remembered by ID as well as by address.
  function choose(path: string, id: string) { rememberFolder(path, id); value = path; }
  function enter(path: string, id: string) { choose(path, id); browse = { path, id }; chosen = ''; }
  // A shortcut opens the folder it points to. Moves stay within one drive, so those to other drives are left out.
  const folders = $derived((listing?.files || []).filter(f => f.mimeType === FOLDER_MIME && (!f.targetId || f.drive === appState.drive)));
  const address = (folder: DriveFile) => folder.path ?? browse.path + encodeURIComponent(folder.name) + '/';
</script>
<div class="folder-picker"><p class="small">Destination: <strong>{value === '/' ? appState.config?.drives?.[appState.drive]?.name || appState.config?.rootLabel || 'My Drive' : displayPath(value)}</strong></p><div class="cluster">{#each listing?.breadcrumbs || [] as crumb (crumb.id)}<button class="btn-link" type="button" onclick={() => enter(crumb.path, crumb.id)}>{crumb.name}</button><Icon name="chevron" size={12} />{/each}</div>{#if error}<p class="feedback" data-tone="danger" role="alert">{error}</p>{/if}<ul class="rows">{#each folders as folder (folder.id)}{@const path = address(folder)}{@const id = folder.targetId || folder.id}{@const blocked = excluded.includes(folder.id) || excluded.includes(id)}<li class="folder-choice"><button class="folder-option" class:is-selected={chosen === folder.id} aria-pressed={chosen === folder.id} type="button" disabled={blocked} title="Click to choose, double-click to open" onclick={() => { if (chosen === folder.id) { chosen = ''; choose(browse.path, listing!.folder.id); } else { chosen = folder.id; choose(path, id); } }} ondblclick={() => enter(path, id)}><Icon name={chosen === folder.id ? 'check' : 'folder'} /><span class="truncate">{folder.name}</span></button><button class="btn-icon" type="button" disabled={blocked} aria-label={'Open ' + folder.name} title="Open folder" onclick={() => enter(path, id)}><Icon name="chevron" size={14} /></button></li>{/each}</ul>{#if busy}<p role="status" class="muted">Loading folders…</p>{:else if listing && !folders.length}<p class="muted small">No subfolders here. You can choose this folder.</p>{/if}{#if pageToken}<button class="btn-quiet" type="button" disabled={busy} onclick={more}>Load more folders</button>{/if}</div>
