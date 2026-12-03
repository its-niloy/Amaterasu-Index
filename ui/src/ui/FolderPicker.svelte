<script lang="ts">
  import { displayPath } from '../lib/format';
  import Icon from './Icon.svelte';
  import { api, message } from '../lib/api';
  import type { Listing } from '../../../shared/types';
  import { FOLDER_MIME } from '../../../shared/types';
  let { value = $bindable('/'), excluded = [] }: { value?: string; excluded?: string[] } = $props();
  // The folder being shown; `value` is the chosen destination, this folder or one of its subfolders.
  // svelte-ignore state_referenced_locally
  let browse = $state(value);
  let listing = $state<Listing | null>(null), error = $state(''), busy = $state(false), pageToken = $state('');
  $effect(() => { const path = browse; const controller = new AbortController(); busy = true; error = ''; listing = null; api.files(path, { sizes: 'false' }, controller.signal).then(data => { if (!controller.signal.aborted) { listing = data; pageToken = data.nextPageToken || ''; } }).catch(e => { if (!controller.signal.aborted) error = message(e); }).finally(() => { if (!controller.signal.aborted) busy = false; }); return () => controller.abort(); });
  async function more() { busy = true; error = ''; const original = listing, path = browse; let current = original; try { const data = await api.files(path, { sizes: 'false', pageToken }); if (browse === path && listing === original && original) { listing = { ...original, files: [...original.files, ...data.files] }; current = listing; pageToken = data.nextPageToken || ''; } } catch (e) { if (browse === path && listing === original) error = message(e); } finally { if (browse === path && listing === current) busy = false; } }
  const enter = (path: string) => { browse = path; value = path; };
  const child = (name: string) => browse + encodeURIComponent(name) + '/';
</script>
<div class="folder-picker"><p class="small">Destination: <strong>{displayPath(value)}</strong></p><div class="cluster">{#each listing?.breadcrumbs || [] as crumb (crumb.id)}<button class="btn-link" type="button" onclick={() => enter(crumb.path)}>{crumb.name}</button><Icon name="chevron" size={12} />{/each}</div>{#if error}<p class="feedback" data-tone="danger" role="alert">{error}</p>{/if}<ul class="rows">{#each listing?.files.filter(f => f.mimeType === FOLDER_MIME) || [] as folder (folder.id)}{@const path = child(folder.name)}<li class="folder-choice"><button class="folder-option" class:is-selected={value === path} aria-pressed={value === path} type="button" disabled={excluded.includes(folder.id)} title="Click to choose, double-click to open" onclick={() => value = value === path ? browse : path} ondblclick={() => enter(path)}><Icon name={value === path ? 'check' : 'folder'} /><span class="truncate">{folder.name}</span></button><button class="btn-icon" type="button" disabled={excluded.includes(folder.id)} aria-label={'Open ' + folder.name} title="Open folder" onclick={() => enter(path)}><Icon name="chevron" size={14} /></button></li>{/each}</ul>{#if busy}<p role="status" class="muted">Loading folders…</p>{:else if listing && !listing.files.some(f => f.mimeType === FOLDER_MIME)}<p class="muted small">No subfolders here. You can choose this folder.</p>{/if}{#if pageToken}<button class="btn-quiet" type="button" disabled={busy} onclick={more}>Load more folders</button>{/if}</div>
