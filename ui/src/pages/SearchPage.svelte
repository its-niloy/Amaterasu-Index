<script lang="ts">
  import { displayPath } from '../lib/format';
  import { appState, redirect } from '../lib/stores.svelte';
  import { api, message, parseLocation, searchUrl } from '../lib/api';
  import type { DriveFile } from '../../../shared/types';
  import Icon from '../ui/Icon.svelte';
  import Select from '../ui/Select.svelte';
  import FileList from '../ui/FileList.svelte';
  import EmptyState from '../ui/EmptyState.svelte';
  import SelectionBar from '../ui/SelectionBar.svelte';
  import Checkbox from '../ui/Checkbox.svelte';
  import { rememberSearch } from '../lib/saved.svelte';
  let selected = $state<string[]>([]);
  let query = $state(appState.url.searchParams.get('q') || ''), type = $state(appState.url.searchParams.get('type') || ''), size = $state(appState.url.searchParams.get('size') || ''), recursive = $state(appState.url.searchParams.get('recursive') === 'true'), files = $state<DriveFile[]>([]), pageToken = $state(''), busy = $state(false), error = $state(''), searched = $state(false), revision = $state(0);
  const path = $derived(appState.url.searchParams.get('path') || '/');
  // Like Google Drive Index, /N:search covers the whole drive. Visitors can narrow it to a folder, or widen it to every drive when allowed.
  const initial = appState.url.searchParams.get('scope');
  let where = $state<'drive' | 'folder' | 'all'>(initial === 'folder' || initial === 'all' ? initial : 'drive');
  const scope = $derived(where === 'all' && !appState.config?.searchAll ? 'drive' : where);
  const params = (current: string, nested: boolean, mime: string, bytes: string, area: string, extra: Record<string, string> = {}) =>
    area === 'folder' ? { path: current, type: mime, size: bytes, recursive: String(nested), ...extra } : { scope: area, type: mime, size: bytes, ...extra };
  const driveName = $derived(appState.config?.drives?.[appState.drive]?.name || appState.config?.rootLabel || 'this drive');
  let match = $state(appState.url.searchParams.get('inside') === 'true' ? 'inside' : 'name'), age = $state(appState.url.searchParams.get('age') || ''), sort = $state('name'), incomplete = $state(false);
  const ages = [{ value: '', label: 'Any time' }, { value: '1', label: 'Past day' }, { value: '7', label: 'Past week' }, { value: '30', label: 'Past month' }, { value: '365', label: 'Past year' }];
  const more_ = $derived<Record<string, string>>({ sort, ...(match === 'inside' ? { inside: 'true' } : {}), ...(age ? { after: new Date(Date.now() - Number(age) * 86400_000).toISOString().slice(0, 10) } : {}) });
  // Google returns matches inside documents by relevance and can't sort them.
  const ranked = $derived(match === 'inside' && !!query.trim());
  // With none of these a search would list the whole drive.
  const asked = $derived(!!query.trim() || !!type || !!age || !!size);
  let generation = 0;
  $effect(() => { const incoming = appState.url.searchParams.get('q'); if (incoming !== null) query = incoming; });
  $effect(() => {
    const q = query, mime = type, bytes = size, nested = recursive, current = path, area = scope, extra = more_, days = age; void revision; generation++;
    const controller = new AbortController(); files = []; selected = []; pageToken = ''; error = ''; incomplete = false; searched = false; busy = asked;
    if (!asked) return () => controller.abort();
    const timer = setTimeout(async () => {
      // So that a reload, a bookmark or Back shows the same search.
      const url = new URL(searchUrl(q), location.origin);
      for (const [name, value] of Object.entries({ path: current === '/' ? '' : current, type: mime, size: bytes, scope: area === 'drive' ? '' : area, recursive: nested ? 'true' : '', inside: extra.inside || '', age: days })) if (value) url.searchParams.set(name, value);
      if (url.pathname + url.search !== location.pathname + location.search && parseLocation(location.pathname)?.command === 'search') redirect(url.pathname + url.search);
      try { const result = await api.search(q, params(current, nested, mime, bytes, area, extra), controller.signal); if (!controller.signal.aborted) { files = result.files; incomplete = !!result.incomplete; pageToken = result.nextPageToken || ''; searched = true; } } catch (e) { if (!controller.signal.aborted) error = message(e); } finally { if (!controller.signal.aborted) busy = false; } }, 250);
    return () => { clearTimeout(timer); controller.abort(); };
  });
  async function more() { busy = true; error = ''; const current = generation; try { const result = await api.search(query, params(path, recursive, type, size, scope, { ...more_, pageToken })); if (generation === current) { files = [...files, ...result.files]; pageToken = result.nextPageToken || ''; } } catch (e) { if (generation === current) error = message(e); } finally { if (generation === current) busy = false; } }
</script>
<div class="page"><header class="page-head"><h1>Search files</h1><p>Find a file by name, contents, format, size or date in {scope === 'all' ? 'every drive' : scope === 'folder' ? 'a folder' : driveName}.</p></header><section class="panel panel-pad search-controls"><form class="search-field search-large" onsubmit={(e) => { e.preventDefault(); rememberSearch(query); revision++; }}><Icon name="search" size={20} /><input type="search" bind:value={query} aria-label="Search Drive files" placeholder="Search by name, type:video, size:>100MB…" /><button class="btn-primary" type="submit">Search</button></form><div class="cluster search-filters"><div class="field"><span>Look in</span><Select label="Look in" value={match} onchange={(value) => match = value} options={[{ value: 'name', label: 'File names' }, { value: 'inside', label: 'Names and contents' }]} /></div><div class="field"><span>File type</span><Select label="File type" value={type} onchange={(value) => type = value} options={[{ value: '', label: 'All types' }, { value: 'folder', label: 'Folders' }, { value: 'image', label: 'Images' }, { value: 'video', label: 'Video' }, { value: 'audio', label: 'Audio' }, { value: 'pdf', label: 'PDF' }, { value: 'document', label: 'Google Workspace' }]} /></div><div class="field"><span>Minimum size</span><Select label="Minimum size" value={size} onchange={(value) => size = value} options={[{ value: '', label: 'Any size' }, { value: '>1MB', label: 'Over 1 MiB' }, { value: '>100MB', label: 'Over 100 MiB' }, { value: '>1GB', label: 'Over 1 GiB' }]} /></div><div class="field"><span>Modified</span><Select label="Modified" value={age} onchange={(value) => age = value} options={ages} /></div><div class="field"><span>Search in</span><Select label="Search in" value={scope} onchange={(value) => where = value as typeof where} options={[{ value: 'drive', label: 'This drive' }, { value: 'folder', label: path === '/' ? 'Top folder only' : 'Folder ' + displayPath(path).split('/').filter(Boolean).at(-1) }, ...(appState.config?.searchAll ? [{ value: 'all', label: 'Every drive' }] : [])]} /></div>{#if scope === 'folder'}<label class="check"><input type="checkbox" bind:checked={recursive} />Include subfolders</label>{/if}{#if scope === 'folder' && path !== '/'}<span class="small muted search-scope">In {displayPath(path)}</span>{/if}</div></section><section class="panel file-panel">{#if selected.length}<SelectionBar allSelected={selected.length === files.length} onselectall={(checked) => selected = checked ? files.map(file => file.id) : []} files={files.filter(file => selected.includes(file.id))} onclear={() => selected = []} />{:else}<div class="explorer-toolbar spread"><div class="cluster"><h2>Results</h2>{#if files.length}<Checkbox class="select-all" label="Select all" text="Select all" checked={selected.length === files.length} indeterminate={selected.length > 0 && selected.length < files.length} onchange={(checked) => selected = checked ? files.map(file => file.id) : []} />{/if}</div><div class="cluster"><span class="small muted numeric" role="status">{busy ? 'Searching…' : `${files.length}${pageToken ? '+' : ''} ${files.length === 1 ? 'match' : 'matches'}`}</span>{#if ranked}<span class="small muted">Best matches first</span>{:else}<div class="sort-label"><span>Sort by</span><div class="sort-select"><Select label="Sort results" value={sort} onchange={(value) => sort = value} options={[{ value: 'name', label: 'Name' }, { value: 'newest', label: 'Newest' }, { value: 'oldest', label: 'Oldest' }, { value: 'largest', label: 'Largest' }, { value: 'smallest', label: 'Smallest' }]} /></div></div>{/if}</div></div>{/if}{#if incomplete}<p class="feedback" data-tone="warning">This index has more folders than one search can check. Search inside a folder to find everything in it.</p>{/if}{#if error}<p class="feedback" data-tone="danger" role="alert">{error}</p>{/if}{#if files.length}<FileList {files} bind:selected ondeleted={(ids, removed) => {
  if (removed) files = files.filter(file => !ids.includes(file.id));
  else revision++;
}} />{:else if searched && !busy && !error}<EmptyState icon="search" title="No matching files" description={pageToken ? 'No matches on this page. Load more results to continue searching.' : 'Try another name, remove a filter, or include subfolders.'} />{:else if busy}<div class="loading-state" role="status"><span class="spinner"></span>Searching files…</div>{:else if !asked}<EmptyState icon="search" title="What are you looking for?" description="Type a name, or pick a file type, size or date." />{/if}{#if pageToken}<div class="load-more"><button class="btn-quiet" type="button" disabled={busy} onclick={more}>Load more results</button></div>{/if}</section></div>
