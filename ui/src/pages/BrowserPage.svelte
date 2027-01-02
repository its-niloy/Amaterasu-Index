<script lang="ts">
  import { displayPath } from '../lib/format';
  import { api, browseUrl, crumbUrl, message, rememberFolder } from '../lib/api';
  import { appState, refreshQuota, toast, navigate, clipboard } from '../lib/stores.svelte';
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
  import { rawUrl, ApiError, itemUrl } from '../lib/api';
  import { FOLDER_MIME } from '../../../shared/types';
  import { remember, recall, forgetListings } from '../lib/listing-cache';
  import { markdown } from '../lib/markdown';
  import { phone } from '../lib/phone';
  import { offerUndo } from '../lib/undo';
  import HomeRows from '../ui/HomeRows.svelte';
  import FavouriteButton from '../ui/FavouriteButton.svelte';
  import GuestLink from '../ui/GuestLink.svelte';
  import PasswordPrompt from '../ui/PasswordPrompt.svelte';
  let { path }: { path: string } = $props();
  // Set when folders here share a name: picks the exact one.
  const folderHint = $derived(appState.url.searchParams.get('id') || '');
  let data = $state.raw<Listing | null>(null), busy = $state(false), error = $state(''), sort = $state('name'), direction = $state('asc'), grid = $state(false), selected = $state.raw<string[]>([]), revision = $state(0);
  let action = $state<'folder' | 'rename' | 'move' | 'trash' | null>(null), item = $state<DriveFile | null>(null), actionIds = $state<string[]>([]), name = $state(''), destination = $state('/'), saving = $state(false), actionError = $state(''), sharing = $state<DriveFile | null>(null);
  const canManage = $derived(!!appState.config?.admin && !appState.config.readOnly);
  const display = $derived(appState.config?.display);
  let readme = $state(''), head = $state(''), filter = $state(''), locked = $state(false), sentinel = $state<HTMLElement | null>(null);
  // Google Drive Index shows a folder's HEAD.md above its files and README.md below them.
  const noteId = (pattern: RegExp, enabled: boolean | undefined) => enabled ? data?.files.find(f => pattern.test(f.name) && Number(f.size || 0) <= 512 * 1024)?.id : undefined;
  const readmeId = $derived(noteId(/^readme\.md$/i, display?.renderReadme)), headId = $derived(noteId(/^head\.md$/i, display?.renderHead));
  function note(id: string | undefined, set: (text: string) => void) {
    set(''); if (!id) return;
    const controller = new AbortController();
    fetch(rawUrl(id), { signal: controller.signal }).then(r => r.ok ? r.text() : '').then(text => { if (!controller.signal.aborted) set(text); }).catch(() => {});
    return () => controller.abort();
  }
  $effect(() => note(readmeId, text => readme = text));
  $effect(() => note(headId, text => head = text));
  // Filters the loaded items by name, like Google Drive Index's "Filter files…" box.
  // Google Drive Index's count bar: items, then files and their total size.
  const summary = $derived.by(() => {
    if (!data) return '';
    if (!data.files.length) return 'Empty folder';
    const files = data.files.filter(f => f.mimeType !== FOLDER_MIME && !f.targetId), total = files.reduce((sum, f) => sum + Number(f.size || 0), 0);
    return `${data.files.length}${data.nextPageToken ? '+' : ''} items · ${files.length} ${files.length === 1 ? 'file' : 'files'}, ${bytes(total)}`;
  });
  const shown = $derived(data ? (filter.trim() ? data.files.filter(f => f.name.toLowerCase().includes(filter.trim().toLowerCase())) : data.files) : []);
  const picked = $derived(new Set(selected)), allPicked = $derived(shown.length > 0 && shown.every(f => picked.has(f.id)));
  // Only what is on screen: nothing the filter hides is ever moved or trashed by "Select all".
  const selectAll = (checked: boolean) => selected = checked ? shown.map(f => f.id) : [];
  // Infinite scroll: the next page loads as the end of the list comes into view.
  $effect(() => {
    const target = sentinel; if (!target || !data?.nextPageToken) return;
    const observer = new IntersectionObserver(entries => { if (entries.some(e => e.isIntersecting) && !busy) void more(); }, { rootMargin: '400px 0px' });
    observer.observe(target); return () => observer.disconnect();
  });
  const quota = $derived(appState.quota?.storageQuota);
  let sizing = $state(false), lastRevision = 0, generation = 0;
  /** Shows a listing, then fills in folder totals, which can take Google many requests, without holding up the files. */
  function show(result: Listing, controller: AbortController) {
    rememberFolder(result.path, result.folder.id);
    data = result; appState.directory = { path: result.path, files: result.files, updated: Date.now() }; appState.breadcrumbs = result.breadcrumbs; appState.currentPath = result.path;
    if (display?.showSizes === false || result.files.every(f => f.mimeType !== FOLDER_MIME || f.targetId || f.folderSize !== undefined)) return;
    sizing = true;
    api.sizes(result.path, { sort, dir: direction, ...(folderHint ? { id: folderHint } : {}) }, controller.signal).then(({ sizes, totalSize }) => {
      if (controller.signal.aborted || data?.path !== result.path) return;
      const files = data.files.map(f => f.id in sizes ? { ...f, folderSize: sizes[f.id] } : f);
      data = { ...data, files, totalSize: data.nextPageToken ? null : totalSize };
      remember(appState.drive, result.path + folderHint, sort, direction, data);
    }).catch(() => {}).finally(() => { if (!controller.signal.aborted) sizing = false; });
  }
  $effect(() => {
    const current = path, order = sort, dir = direction, drive = appState.drive, hint = folderHint;
    // Refresh and changes made here skip the remembered copy.
    if (revision !== lastRevision) { lastRevision = revision; forgetListings(); }
    generation++; const controller = new AbortController(); error = ''; locked = false; selected = []; filter = ''; sizing = false; appState.currentPath = current;
    // A folder seen moments ago appears at once, the way Google Drive Index feels, and quietly refreshes.
    const cached = recall(drive, current + hint, order, dir);
    if (cached) { data = cached; busy = false; appState.breadcrumbs = cached.breadcrumbs; } else { data = null; busy = true; }
    api.files(current, { sort: order, dir, ...(hint ? { id: hint } : {}) }, controller.signal).then(result => { if (controller.signal.aborted) return; remember(drive, current + hint, order, dir, result); show(result, controller); }).catch(e => { if (controller.signal.aborted) return; if (e instanceof ApiError && e.passwordRequired) { locked = true; data = null; appState.breadcrumbs = []; } else if (!cached) error = message(e); }).finally(() => { if (!controller.signal.aborted) busy = false; });
    return () => controller.abort();
  });
  async function more() {
    const at = generation, pageToken = data?.nextPageToken; if (!pageToken) return;
    busy = true; error = '';
    try {
      const next = await api.files(path, { sort, dir: direction, pageToken, ...(folderHint ? { id: folderHint } : {}) });
      // Folder sizes may have arrived meanwhile, so this adds to the list as it is now.
      if (at !== generation || data?.nextPageToken !== pageToken) return;
      data = { ...next, uncheckedShortcuts: (data.uncheckedShortcuts || 0) + (next.uncheckedShortcuts || 0), files: [...data.files, ...next.files], totalSize: null };
      appState.directory = { path: data.path, files: data.files, updated: Date.now() };
    } catch (e) { if (at === generation) error = message(e); } finally { if (at === generation) busy = false; }
  }
  function choose(id: string) { selected = selected.includes(id) ? selected.filter(x => x !== id) : [...selected, id]; }
  function open(next: typeof action, file?: DriveFile) { action = next; item = file || null; actionIds = file ? [file.id] : [...selected]; name = next === 'rename' ? file?.name || '' : ''; destination = path; actionError = ''; }
  /** Dragging items onto a folder row moves them there, without the dialog. */
  async function transfer(action: 'move' | 'copy', from: string, ids: string[], folderId: string | undefined, to: string, toId: string | undefined, where: string) {
    try {
      const failed = (await api.batch(action, from, ids, to, folderId, toId)).filter(r => !r.ok), done = ids.length - failed.length;
      toast(failed.length ? failed.map(r => r.error).join(' ') : `${action === 'move' ? 'Moved' : 'Copied'} ${done} ${done === 1 ? 'item' : 'items'} to ${where}.`, failed.length ? 'info' : 'success');
      return !failed.length;
    } catch (e) { toast(message(e), 'info'); return false; } finally { revision++; void refreshQuota(); }
  }
  function dropOn(ids: string[], folder: DriveFile) {
    // A shortcut can lead to another drive, and moves stay within one.
    if (folder.targetId && folder.drive !== appState.drive) { toast(`“${folder.name}” is on another drive. Items can only be moved within one drive.`, 'info'); return; }
    return transfer('move', path, ids, data?.folder.id, folder.path ?? path + encodeURIComponent(folder.name) + '/', folder.targetId || folder.id, `“${folder.name}”`);
  }
  function clip(mode: 'cut' | 'copy', ids: string[]) {
    clipboard.items = { mode, drive: appState.drive, path, folderId: data?.folder.id || '', ids };
    toast(`${mode === 'cut' ? 'Cut' : 'Copied'} ${ids.length} ${ids.length === 1 ? 'item' : 'items'}. Open a folder and press Ctrl+V to paste.`, 'info');
  }
  let pasting = false;
  async function paste() {
    const items = clipboard.items; if (!items || !data || pasting) return;
    // Each drive has its own Drive client on the Worker, so items paste within the drive they came from.
    if (items.drive !== appState.drive) { toast('Paste into a folder on the drive these items came from.', 'info'); return; }
    pasting = true;
    try { if (await transfer(items.mode === 'cut' ? 'move' : 'copy', items.path, items.ids, items.folderId, path, data.folder.id, 'this folder') && items.mode === 'cut') clipboard.items = null; } finally { pasting = false; }
  }
  const storageHref = $derived('/storage?' + new URLSearchParams({ drive: String(appState.drive), path, ...(folderHint ? { id: folderHint } : {}) }));
  const uploadHref = $derived('/uploads?' + new URLSearchParams({ drive: String(appState.drive), path, ...(data?.folder.id && folderHint ? { id: data.folder.id } : {}) }));
  // Google Drive's shortcuts. Typing in a field, an open dialog or menu keeps its own keys.
  function keys(event: KeyboardEvent) {
    const target = event.target as HTMLElement, key = event.key, mod = event.ctrlKey || event.metaKey;
    if (event.defaultPrevented || action || locked || !data || document.querySelector('dialog[open]') || target.closest('input:not([type=checkbox]), textarea, select, [contenteditable="true"], [role=menu], [role=listbox]')) return;
    const chosen = data.files.filter(f => picked.has(f.id)), lower = key.toLowerCase();
    const run = (fn: () => void) => { event.preventDefault(); fn(); };
    if (mod && lower === 'a') run(() => selectAll(true));
    // Leave the browser's own copy alone while text on the page is highlighted.
    else if (mod && (lower === 'c' || lower === 'x') && canManage && chosen.length && !getSelection()?.toString()) run(() => clip(lower === 'x' ? 'cut' : 'copy', chosen.map(f => f.id)));
    else if (mod && lower === 'v' && !event.repeat && canManage && clipboard.items) run(() => void paste());
    else if (mod || event.altKey) return;
    else if (key === 'Escape' && selected.length) run(() => selected = []);
    else if (key === '/') run(() => document.getElementById('file-search')?.focus());
    else if (key === 'Enter' && chosen.length === 1 && !target.closest('a, button')) run(() => navigate(itemUrl(chosen[0])));
    else if (!canManage) return;
    else if ((key === 'Delete' || key === '#') && chosen.length) run(() => open('trash'));
    else if ((key === 'F2' || key === 'n') && chosen.length === 1) run(() => open('rename', chosen[0]));
    else if ((lower === 'z' || lower === 'm') && !event.shiftKey && chosen.length) run(() => open('move'));
    else if (key === 'F' && event.shiftKey) run(() => open('folder'));
    else if (key === 'U' && event.shiftKey) run(() => navigate(uploadHref));
  }
  async function save() {
    if (saving || !action) return; saving = true; actionError = '';
    try {
      if (action === 'folder') { await api.folder(path, name, false, appState.drive, data?.folder.id); toast('Folder created.'); }
      else if (action === 'rename' && item) { await api.rename(path, item.id, name, data?.folder.id); toast('File renamed.'); }
      else {
        const results = await api.batch(action as 'move' | 'trash', path, actionIds, destination, data?.folder.id), failed = results.filter(r => !r.ok);
        const done = results.filter(r => r.ok).map(r => r.id);
        if (action === 'move') { if (!failed.length) toast('Selection moved.'); }
        else if (done.length) offerUndo(done.length === 1 ? 'Item moved to trash.' : `${done.length} items moved to trash.`, { path, folderId: data?.folder.id || '', drive: appState.drive }, done, () => revision++);
        if (failed.length) { actionError = failed.map(r => r.error).join(' '); actionIds = failed.map(r => r.id); revision++; return; }
      }
      action = null; revision++; void refreshQuota();
    } catch (e) { actionError = message(e); } finally { saving = false; }
  }
</script>
<svelte:window onkeydown={keys} />
<div class="page browser-page">
  <header class="page-head spread"><div><h1>{data?.breadcrumbs.at(-1)?.name || (path === '/' ? appState.config?.rootLabel || 'My Drive' : displayPath(path.split('/').filter(Boolean).at(-1) || 'Files'))}</h1><p>Browse, preview, and share your files.</p></div><div class="cluster">{#if canManage}<button class="btn-quiet" type="button" title="Shift+F" onclick={() => open('folder')}><Icon name="plus" />New folder</button><a class="btn btn-primary" href={uploadHref} title="Shift+U"><Icon name="upload" />Upload files</a>{/if}</div></header>
  {#if path === '/' && !appState.config?.multiDrive && !locked}<HomeRows />{/if}
  {#if locked}<PasswordPrompt {path} id={folderHint} onunlock={() => revision++} />{:else}
  {#if head}<section class="panel panel-pad readme-panel head-panel" aria-label="HEAD.md"><article class="markdown-preview">{@html markdown(head)}</article></section>{/if}
  <div class="stats compact-stats"><div class="stat panel"><div class="stat-head"><Icon name="folder" /><h3>Items</h3></div><strong class="stat-value">{data ? data.files.length + (data.nextPageToken ? '+' : '') : '–'}</strong><span class="stat-note">{data?.nextPageToken ? 'More items available below' : 'Files and folders'}</span></div>{#if display?.showSizes !== false}<div class="stat panel"><div class="stat-head"><Icon name="drive" /><h3>Folder size</h3></div><strong class="stat-value">{sizing && data?.totalSize == null ? '…' : bytes(data?.totalSize)}</strong><span class="stat-note">{sizing ? 'Adding up folders…' : data?.totalSize == null ? 'Too large to total quickly' : 'Includes nested files'}</span></div>{/if}{#if display?.showQuota !== false}<div class="stat panel"><div class="stat-head"><Icon name="drive" /><h3>Storage used</h3></div><strong class="stat-value">{bytes(quota?.usage)}</strong><span class="stat-note">{quota?.limit ? 'of ' + bytes(quota.limit) + ' total storage' : quota ? 'No account limit reported' : 'Storage information unavailable'}</span></div>{/if}</div>
  <section class="panel file-panel" aria-label="Drive explorer">
    {#if selected.length && data}<SelectionBar allSelected={allPicked} onselectall={selectAll} files={data.files.filter(file => picked.has(file.id))} managed={!!appState.config?.admin} onclear={() => selected = []}>{#if appState.config?.admin && selected.length === 1}<button class="btn-quiet" type="button" onclick={() => sharing = data?.files.find(f => f.id === selected[0]) ?? null}><Icon name="guest" />Guest link</button>{/if}{#if canManage}<button class="btn-quiet" type="button" onclick={() => open('move')}><Icon name="move" />Move</button><button class="btn-danger" type="button" onclick={() => open('trash')}><Icon name="trash" />Trash</button>{/if}</SelectionBar>
    {:else}
    <div class="explorer-toolbar spread"><div class="cluster">{#if data && data.breadcrumbs.length > 1}<a class="btn btn-icon to-parent" href={crumbUrl(data.breadcrumbs.at(-2)!)} aria-label="Go to parent folder"><Icon name="back" /></a>{/if}<h2>Files</h2><button type="button" class="btn-icon" aria-label="Refresh folder" disabled={busy} onclick={() => revision++}><Icon name="refresh" size={16} /></button>{#if appState.config?.admin && !phone.current}<a class="btn btn-icon" href={storageHref} title="Show this folder in the storage map" aria-label="Show this folder in the storage map"><Icon name="storage" size={16} /></a>{/if}{#if data && path !== '/'}<FavouriteButton compact file={data.folder} />{#if appState.config?.admin}<button class="btn-icon" type="button" title="Guest link for this folder" aria-label="Guest link for this folder" onclick={() => sharing = data?.folder ?? null}><Icon name="guest" size={16} /></button>{/if}{/if}{#if shown.length}<Checkbox class="select-all" label="Select all" text="Select all" checked={allPicked} indeterminate={selected.length > 0 && !allPicked} onchange={selectAll} />{/if}</div><div class="cluster">{#if data && data.files.length > 1}<label class="filter-field"><Icon name="search" size={15} /><input type="search" bind:value={filter} placeholder="Filter…" aria-label="Filter the loaded files by name" /></label>{/if}<div class="sort-label"><span>Sort by</span><div class="sort-select"><Select label="Sort files" value={sort} onchange={(value) => sort = value} options={[{ value: 'name', label: 'Name' }, { value: 'size', label: 'Size' }, { value: 'modifiedTime', label: 'Modified' }]} /></div></div><button class="btn-icon sort-direction-button" type="button" onclick={() => direction = direction === 'asc' ? 'desc' : 'asc'} aria-label={direction === 'asc' ? 'Sort descending' : 'Sort ascending'}><Icon name="list" size={16} /><span class="sort-direction">{direction === 'asc' ? '↑' : '↓'}</span></button><div class="segmented" aria-label="View"><button type="button" class:active={!grid} aria-pressed={!grid} aria-label="List view" onclick={() => grid = false}><Icon name="list" size={16} /></button><button type="button" class:active={grid} aria-pressed={grid} aria-label="Grid view" onclick={() => grid = true}><Icon name="grid" size={16} /></button></div></div></div>
    {/if}
    {#if error}<div class="feedback" data-tone="danger" role="alert"><Icon name="alert" /><span>{error}</span><button class="btn-quiet" type="button" onclick={() => revision++}>Retry</button></div>{/if}
    {#if data?.uncheckedShortcuts}<div class="feedback" data-tone="warning"><span>{data.uncheckedShortcuts} {data.uncheckedShortcuts === 1 ? 'shortcut was' : 'shortcuts were'} not checked in time and {data.uncheckedShortcuts === 1 ? 'is' : 'are'} not shown.</span><button class="btn-quiet" type="button" disabled={busy} onclick={() => revision++}>Check the rest</button></div>{/if}
    {#if busy && !data}<div class="skeleton-rows" role="status"><span class="visually-hidden">Loading files…</span>{#each { length: 6 } as _}<i></i>{/each}</div>{:else if data?.files.length && !shown.length}<EmptyState icon="search" title="No matching files" description={'Nothing loaded here has “' + filter.trim() + '” in its name.' + (data.nextPageToken ? ' Scroll down to load more.' : '')} />{:else if data?.files.length}<FileList files={shown} {grid} {selected} onselect={choose} {sort} dir={direction} onsort={(field) => { if (sort === field) direction = direction === 'asc' ? 'desc' : 'asc'; else { sort = field; direction = 'asc'; } }} manageable={canManage} onmanage={(next, file) => open(next, file)} onmovedrop={canManage ? dropOn : undefined} cut={clipboard.items?.mode === 'cut' && clipboard.items.drive === appState.drive && clipboard.items.path === path ? clipboard.items.ids : []} />{:else if !error}<EmptyState title="This folder is empty" description={canManage ? 'Upload a file or create a folder to get started.' : 'Files will appear here when they are added.'} />{/if}
    {#if data?.nextPageToken}<div class="load-more" bind:this={sentinel}><button class="btn-quiet" type="button" disabled={busy} onclick={more}>{busy ? 'Loading…' : 'Load more files'}</button></div>{/if}
    <footer class="explorer-footer spread"><span class="small muted numeric">{data ? summary : 'Drive explorer'}</span><a class="btn btn-link" href={'/api/links?' + new URLSearchParams({ drive: String(appState.drive), path, ...(folderHint ? { id: folderHint } : {}) })} download><Icon name="download" size={14} />Download links</a></footer>
  </section>
  {/if}
  {#if readme && !locked}<section class="panel panel-pad readme-panel" aria-label="README.md"><p class="readme-label small muted"><Icon name="file" size={14} />README.md</p><article class="markdown-preview">{@html markdown(readme)}</article></section>{/if}
</div>
{#if sharing}<GuestLink file={sharing} onclose={() => sharing = null} />{/if}
{#if action}
  <Modal title={action === 'folder' ? 'New folder' : action === 'rename' ? 'Rename item' : action === 'move' ? 'Move selection' : 'Move to trash'} onclose={() => { if (!saving) action = null; }}>
    {#if action === 'folder' || action === 'rename'}<form id="manage-form" onsubmit={(e) => { e.preventDefault(); void save(); }}><label class="field"><span>{action === 'folder' ? 'Folder name' : 'Name'}</span><input required maxlength="500" bind:value={name} disabled={saving} autocomplete="off" /></label></form>{:else if action === 'move'}<p>Choose a destination for {actionIds.length} {actionIds.length === 1 ? 'item' : 'items'}.</p><FolderPicker bind:value={destination} excluded={actionIds} />{:else}<p>{actionIds.length === 1 && item ? `“${item.name}”` : `${actionIds.length} items`} will move to Google Drive’s trash. You can undo this right after, or restore from Trash in the menu for 30 days.</p>{/if}
    {#if actionError}<p class="feedback" data-tone="danger" role="alert">{actionError}</p>{/if}
    {#snippet actions()}<button class="btn-quiet" type="button" disabled={saving} onclick={() => action = null}>Cancel</button><button class={action === 'trash' ? 'btn-danger' : 'btn-primary'} type="button" disabled={saving || ((action === 'folder' || action === 'rename') && !name.trim()) || (action === 'move' && destination === path)} onclick={save}>{saving ? 'Saving…' : action === 'trash' ? 'Move to trash' : action === 'move' ? 'Move' : action === 'folder' ? 'Create folder' : 'Save name'}</button>{/snippet}
  </Modal>
{/if}
