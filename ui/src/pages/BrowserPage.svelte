<script lang="ts">
  import { displayPath } from '../lib/format';
  import { api, browseUrl, message } from '../lib/api';
  import { appState, refreshQuota, toast } from '../lib/stores.svelte';
  import type { Listing, DriveFile } from '../../../shared/types';
  import { bytes } from '../lib/format';
  import Icon from '../ui/Icon.svelte';
  import Select from '../ui/Select.svelte';
  import FileList from '../ui/FileList.svelte';
  import EmptyState from '../ui/EmptyState.svelte';
  import Modal from '../ui/Modal.svelte';
  import FolderPicker from '../ui/FolderPicker.svelte';
  import SelectionBar from '../ui/SelectionBar.svelte';
  import Checkbox from '../ui/Checkbox.svelte';
  import { rawUrl, ApiError } from '../lib/api';
  import { markdown } from '../lib/markdown';
  import PasswordPrompt from '../ui/PasswordPrompt.svelte';
  let { path }: { path: string } = $props();
  let data = $state<Listing | null>(null), busy = $state(false), error = $state(''), sort = $state('name'), direction = $state('asc'), grid = $state(false), selected = $state<string[]>([]), revision = $state(0);
  let action = $state<'folder' | 'rename' | 'move' | 'trash' | null>(null), item = $state<DriveFile | null>(null), actionIds = $state<string[]>([]), name = $state(''), destination = $state('/'), saving = $state(false), actionError = $state('');
  const canManage = $derived(!!appState.config?.admin && !appState.config.readOnly);
  const display = $derived(appState.config?.display);
  let readme = $state(''), head = $state(''), filter = $state(''), locked = $state(false), sentinel = $state<HTMLElement | null>(null);
  // Google Drive Index shows a folder's HEAD.md above its files and README.md below them.
  function notes(pattern: RegExp, enabled: boolean | undefined, set: (text: string) => void) {
    const file = enabled ? data?.files.find(f => pattern.test(f.name) && Number(f.size || 0) <= 512 * 1024) : undefined;
    set(''); if (!file) return;
    const controller = new AbortController();
    fetch(rawUrl(file.id), { signal: controller.signal }).then(r => r.ok ? r.text() : '').then(text => { if (!controller.signal.aborted) set(text); }).catch(() => {});
    return () => controller.abort();
  }
  $effect(() => notes(/^readme\.md$/i, display?.renderReadme, text => readme = text));
  $effect(() => notes(/^head\.md$/i, display?.renderHead, text => head = text));
  // Filters the loaded items by name, like Google Drive Index's "Filter files…" box.
  const shown = $derived(data ? (filter.trim() ? data.files.filter(f => f.name.toLowerCase().includes(filter.trim().toLowerCase())) : data.files) : []);
  // Infinite scroll: the next page loads as the end of the list comes into view.
  $effect(() => {
    const target = sentinel; if (!target || !data?.nextPageToken) return;
    const observer = new IntersectionObserver(entries => { if (entries.some(e => e.isIntersecting) && !busy) void more(); }, { rootMargin: '400px 0px' });
    observer.observe(target); return () => observer.disconnect();
  });
  const quota = $derived(appState.quota?.storageQuota);
  $effect(() => {
    const current = path, order = sort, dir = direction; void revision;
    const controller = new AbortController(); busy = true; error = ''; locked = false; data = null; selected = []; filter = ''; appState.currentPath = current;
    api.files(current, { sort: order, dir }, controller.signal).then(result => { if (!controller.signal.aborted) { data = result; appState.directory = { path: result.path, files: result.files, updated: Date.now() }; appState.breadcrumbs = result.breadcrumbs; appState.currentPath = result.path; } }).catch(e => { if (controller.signal.aborted) return; if (e instanceof ApiError && e.passwordRequired) { locked = true; appState.breadcrumbs = []; } else error = message(e); }).finally(() => { if (!controller.signal.aborted) busy = false; });
    return () => controller.abort();
  });
  async function more() { if (!data?.nextPageToken) return; const original = data; let current = original; busy = true; error = ''; try { const next = await api.files(path, { sort, dir: direction, pageToken: data.nextPageToken }); if (data === original) { data = { ...next, files: [...original.files, ...next.files], totalSize: null }; current = data; appState.directory = { path: data.path, files: data.files, updated: Date.now() }; } } catch (e) { if (data === original) error = message(e); } finally { if (data === current) busy = false; } }
  function choose(id: string) { selected = selected.includes(id) ? selected.filter(x => x !== id) : [...selected, id]; }
  function open(next: typeof action, file?: DriveFile) { action = next; item = file || null; actionIds = file ? [file.id] : [...selected]; name = next === 'rename' ? file?.name || '' : ''; destination = '/'; actionError = ''; }
  async function save() {
    if (saving || !action) return; saving = true; actionError = '';
    try {
      if (action === 'folder') { await api.folder(path, name); toast('Folder created.'); }
      else if (action === 'rename' && item) { await api.rename(path, item.id, name); toast('File renamed.'); }
      else {
        const results = await api.batch(action as 'move' | 'trash', path, actionIds, destination), failed = results.filter(r => !r.ok);
        if (failed.length) { actionError = failed.map(r => r.error).join(' '); selected = failed.map(r => r.id); actionIds = [...selected]; revision++; return; }
        toast(action === 'move' ? 'Selection moved.' : 'Selection moved to trash.');
      }
      action = null; revision++; void refreshQuota();
    } catch (e) { actionError = message(e); } finally { saving = false; }
  }
</script>
<div class="page browser-page">
  <header class="page-head spread"><div><h1>{data?.breadcrumbs.at(-1)?.name || (path === '/' ? appState.config?.rootLabel || 'My Drive' : displayPath(path.split('/').filter(Boolean).at(-1) || 'Files'))}</h1><p>Browse, preview, and share your files.</p></div><div class="cluster">{#if canManage}<button class="btn-quiet" type="button" onclick={() => open('folder')}><Icon name="plus" />New folder</button><a class="btn btn-primary" href={'/uploads?' + new URLSearchParams({ drive: String(appState.drive), path })}><Icon name="upload" />Upload files</a>{/if}</div></header>
  {#if locked}<PasswordPrompt {path} onunlock={() => revision++} />{:else}
  {#if head}<section class="panel panel-pad readme-panel head-panel" aria-label="HEAD.md"><article class="markdown-preview">{@html markdown(head)}</article></section>{/if}
  <div class="stats compact-stats"><div class="stat panel"><div class="stat-head"><Icon name="folder" /><h3>Items</h3></div><strong class="stat-value">{data ? data.files.length + (data.nextPageToken ? '+' : '') : '–'}</strong><span class="stat-note">{data?.nextPageToken ? 'More items available below' : 'Files and folders'}</span></div>{#if display?.showSizes !== false}<div class="stat panel"><div class="stat-head"><Icon name="drive" /><h3>Folder size</h3></div><strong class="stat-value">{bytes(data?.totalSize)}</strong><span class="stat-note">{data?.totalSize == null ? 'Unavailable until a complete bounded estimate' : 'Includes nested files'}</span></div>{/if}{#if display?.showQuota !== false}<div class="stat panel"><div class="stat-head"><Icon name="drive" /><h3>Storage used</h3></div><strong class="stat-value">{bytes(quota?.usage)}</strong><span class="stat-note">{quota?.limit ? 'of ' + bytes(quota.limit) + ' total storage' : quota ? 'No account limit reported' : 'Storage information unavailable'}</span></div>{/if}</div>
  <section class="panel file-panel" aria-label="Drive explorer">
    {#if selected.length && data}<SelectionBar allSelected={selected.length === data.files.length} onselectall={(checked) => selected = checked ? data!.files.map(file => file.id) : []} managed={canManage} files={data.files.filter(file => selected.includes(file.id))} onclear={() => selected = []}>{#if canManage}<button class="btn-quiet" type="button" onclick={() => open('move')}><Icon name="move" />Move</button><button class="btn-danger" type="button" onclick={() => open('trash')}><Icon name="trash" />Trash</button>{/if}</SelectionBar>
    {:else}
    <div class="explorer-toolbar spread"><div class="cluster">{#if data && data.breadcrumbs.length > 1}<a class="btn btn-icon" href={browseUrl(data.breadcrumbs.at(-2)!.path)} aria-label="Go to parent folder"><Icon name="back" /></a>{/if}<h2>Files</h2><button type="button" class="btn-icon" aria-label="Refresh folder" disabled={busy} onclick={() => revision++}><Icon name="refresh" size={16} /></button>{#if data?.files.length}<Checkbox class="select-all" label="Select all" text="Select all" checked={selected.length === data.files.length} indeterminate={selected.length > 0 && selected.length < data.files.length} onchange={(checked) => selected = checked ? data!.files.map(f => f.id) : []} />{/if}</div><div class="cluster">{#if data && data.files.length > 1}<label class="filter-field"><Icon name="search" size={15} /><input type="search" bind:value={filter} placeholder="Filter files…" aria-label="Filter the loaded files by name" /></label>{/if}<div class="sort-label"><span>Sort by</span><div class="sort-select"><Select label="Sort files" value={sort} onchange={(value) => sort = value} options={[{ value: 'name', label: 'Name' }, { value: 'size', label: 'Size' }, { value: 'modifiedTime', label: 'Modified' }]} /></div></div><button class="btn-icon" type="button" onclick={() => direction = direction === 'asc' ? 'desc' : 'asc'} aria-label={direction === 'asc' ? 'Sort descending' : 'Sort ascending'}><Icon name="list" size={16} /><span class="sort-direction">{direction === 'asc' ? '↑' : '↓'}</span></button><div class="segmented" aria-label="View"><button type="button" class:active={!grid} aria-pressed={!grid} aria-label="List view" onclick={() => grid = false}><Icon name="list" size={16} /></button><button type="button" class:active={grid} aria-pressed={grid} aria-label="Grid view" onclick={() => grid = true}><Icon name="grid" size={16} /></button></div></div></div>
    {/if}
    {#if error}<div class="feedback" data-tone="danger" role="alert"><Icon name="alert" /><span>{error}</span><button class="btn-quiet" type="button" onclick={() => revision++}>Retry</button></div>{/if}
    {#if busy && !data}<div class="loading-state" role="status"><span class="spinner"></span>Loading files…</div>{:else if data?.files.length && !shown.length}<EmptyState icon="search" title="No matching files" description={'Nothing loaded here has “' + filter.trim() + '” in its name.' + (data.nextPageToken ? ' Scroll down to load more.' : '')} />{:else if data?.files.length}<FileList files={shown} {grid} {selected} onselect={choose} manageable={canManage} onmanage={(next, file) => open(next, file)} />{:else if !error}<EmptyState title="This folder is empty" description={canManage ? 'Upload a file or create a folder to get started.' : 'Files will appear here when they are added.'} />{/if}
    {#if data?.nextPageToken}<div class="load-more" bind:this={sentinel}><button class="btn-quiet" type="button" disabled={busy} onclick={more}>{busy ? 'Loading…' : 'Load more files'}</button></div>{/if}
    <footer class="explorer-footer spread"><span class="small muted">{data ? `${data.files.length} items shown` : 'Drive explorer'}</span><a class="btn btn-link" href={'/api/links?' + new URLSearchParams({ drive: String(appState.drive), path })} download><Icon name="download" size={14} />Download links</a></footer>
  </section>
  {/if}
  {#if readme && !locked}<section class="panel panel-pad readme-panel" aria-label="README.md"><p class="readme-label small muted"><Icon name="file" size={14} />README.md</p><article class="markdown-preview">{@html markdown(readme)}</article></section>{/if}
</div>
{#if action}
  <Modal title={action === 'folder' ? 'New folder' : action === 'rename' ? 'Rename item' : action === 'move' ? 'Move selection' : 'Move to trash'} onclose={() => { if (!saving) action = null; }}>
    {#if action === 'folder' || action === 'rename'}<form id="manage-form" onsubmit={(e) => { e.preventDefault(); void save(); }}><label class="field"><span>{action === 'folder' ? 'Folder name' : 'Name'}</span><input required maxlength="500" bind:value={name} disabled={saving} autocomplete="off" /></label></form>{:else if action === 'move'}<p>Choose a destination for {actionIds.length} {actionIds.length === 1 ? 'item' : 'items'}.</p><FolderPicker bind:value={destination} excluded={actionIds} />{:else}<p>{actionIds.length === 1 && item ? `“${item.name}”` : `${actionIds.length} items`} will move to Google Drive’s trash. You can restore them from Google Drive for 30 days.</p>{/if}
    {#if actionError}<p class="feedback" data-tone="danger" role="alert">{actionError}</p>{/if}
    {#snippet actions()}<button class="btn-quiet" type="button" disabled={saving} onclick={() => action = null}>Cancel</button><button class={action === 'trash' ? 'btn-danger' : 'btn-primary'} type="button" disabled={saving || ((action === 'folder' || action === 'rename') && !name.trim())} onclick={save}>{saving ? 'Saving…' : action === 'trash' ? 'Move to trash' : action === 'move' ? 'Move here' : action === 'folder' ? 'Create folder' : 'Save name'}</button>{/snippet}
  </Modal>
{/if}
