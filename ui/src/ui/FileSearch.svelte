<script lang="ts">
  import { tick } from 'svelte';
  import Icon, { fileIcon } from './Icon.svelte';
  import { api, message, itemUrl, searchUrl } from '../lib/api';
  import { appState, navigate } from '../lib/stores.svelte';
  import { bytes, displayPath } from '../lib/format';
  import { floating } from '../lib/floating';
  import { pop, shrink } from '../lib/motion';
  import { saved, rememberSearch, forgetSearches } from '../lib/saved.svelte';
  import { FOLDER_MIME, type DriveFile } from '../../../shared/types';

  const id = $props.id();
  let query = $state('');
  let open = $state(false);
  let results = $state<DriveFile[]>([]);
  let active = $state(-1);
  let busy = $state(false);
  let error = $state('');
  let form = $state<HTMLFormElement | null>(null);
  let popup = $state<HTMLElement | null>(null);
  const path = $derived(appState.url.searchParams.get('path') || appState.currentPath);
  // An empty box offers the visitor's own past searches instead.
  const past = $derived(query.trim() ? [] : saved.searches);
  const visible = $derived(open && (!!query.trim() || past.length > 0));
  const options = $derived(past.length ? past.length + 1 : results.length);
  const activeId = $derived(!visible || active < 0 ? undefined : past.length ? `${id}-past-${active}` : results[active] ? `${id}-${results[active].id}` : undefined);
  const isMac = /Mac|iPhone|iPad/.test(navigator.platform);
  const cache = new Map<string, { files: DriveFile[]; expires: number }>();

  $effect(() => { query = appState.url.searchParams.get('q') || ''; open = false; });
  $effect(() => { void appState.directory; void appState.config?.admin; cache.clear(); });
  $effect(() => {
    const q = query.trim(), folder = path, directory = appState.directory;
    active = -1; error = ''; busy = false;
    if (!visible || !q) { results = []; return; }
    const key = JSON.stringify([folder, q.toLocaleLowerCase()]);
    const cached = cache.get(key);
    if (cached && cached.expires > Date.now()) { results = cached.files; return; }
    // Loaded folder entries can answer immediately while Drive searches the complete folder.
    const words = q.toLocaleLowerCase().split(/\s+/);
    results = directory.path === folder && Date.now() - directory.updated < 30_000 && !/[:<>"']/.test(q)
      ? directory.files.filter(file => words.every(word => file.name.toLocaleLowerCase().includes(word))).slice(0, 6)
      : [];
    busy = true;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const page = await api.search(q, appState.config?.searchAll ? { scope: 'all' } : { scope: 'drive' }, controller.signal);
        if (controller.signal.aborted) return;
        const selectedId = results[active]?.id;
        results = page.files.slice(0, 6);
        active = selectedId ? results.findIndex(file => file.id === selectedId) : -1;
        if (cache.size >= 40) cache.delete(cache.keys().next().value!);
        cache.set(key, { files: results, expires: Date.now() + 30_000 });
      } catch (e) { if (!controller.signal.aborted) error = message(e); }
      finally { if (!controller.signal.aborted) busy = false; }
    }, 160);
    return () => { clearTimeout(timer); controller.abort(); };
  });

  function allResults() { open = false; rememberSearch(query); const url = new URL(searchUrl(query.trim()), location.origin); if (path !== '/') url.searchParams.set('path', path); navigate(url.pathname + url.search); }
  function searchAgain(text: string) { query = text; allResults(); }
  function choose(file: DriveFile) { open = false; rememberSearch(query); navigate(itemUrl(file)); }
  async function keys(event: KeyboardEvent) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault(); open = true;
      active = options ? Math.max(0, Math.min(options - 1, active + (event.key === 'ArrowDown' ? 1 : -1))) : -1;
      await tick();
      if (activeId) document.getElementById(activeId)?.scrollIntoView({ block: 'nearest' });
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (visible && past[active]) searchAgain(past[active]);
      else if (visible && past.length && active === past.length) forgetSearches();
      else if (visible && active >= 0 && results[active]) choose(results[active]); else allResults();
    } else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); open = false; }
    else if (event.key === 'Tab') open = false;
  }
  function blur() {
    setTimeout(() => { if (!form?.contains(document.activeElement) && !popup?.contains(document.activeElement)) open = false; }, 0);
  }
</script>

<form bind:this={form} class="search-trigger topbar-search" role="search" onsubmit={(event) => { event.preventDefault(); allResults(); }} onfocusout={blur}>
  <button class="search-submit" type="submit" aria-label="Search files"><Icon name="search" size={16} /></button>
  <input id="file-search" type="search" role="combobox" bind:value={query} placeholder="Search files…" aria-label="Search this drive" aria-keyshortcuts="Control+F Meta+F" aria-autocomplete="list" aria-haspopup="listbox" aria-expanded={visible} aria-controls={visible ? id : undefined} aria-activedescendant={activeId} autocomplete="off" oninput={() => open = true} onfocus={() => open = true} onclick={() => open = true} onkeydown={keys} />
  <span class="search-keys" aria-hidden="true"><kbd>{isMac ? '⌘' : 'Ctrl'}</kbd><kbd>F</kbd></span>
</form>

{#if visible}
  <div bind:this={popup} class="search-suggestions" use:floating={{ anchor: form, align: 'end', matchWidth: true, onclose: () => open = false }} in:pop out:shrink>
    {#if past.length}
    <div class="suggestion-heading"><span>Past searches</span></div>
    <ul {id} role="listbox" aria-label="Past searches">
      {#each past as text, index (text)}
        <li id="{id}-past-{index}" role="option" aria-selected={active === index} class:active={active === index} onpointermove={() => active = index} onpointerdown={(event) => event.preventDefault()} onclick={() => searchAgain(text)} onkeydown={() => {}}><Icon name="history" size={18} /><span class="suggestion-name truncate">{text}</span></li>
      {/each}
        <li id="{id}-past-{past.length}" role="option" aria-selected={active === past.length} class:active={active === past.length} onpointermove={() => active = past.length} onpointerdown={(event) => event.preventDefault()} onclick={forgetSearches} onkeydown={() => {}}><Icon name="x" size={18} /><span class="suggestion-name">Clear past searches</span></li>
    </ul>
    {:else}
    <div class="suggestion-heading"><span class="truncate">In {path === '/' ? appState.config?.rootLabel || 'My Drive' : displayPath(path)}</span><span class="small" role="status">{busy ? 'Searching…' : `${results.length}${results.length === 6 ? '+' : ''} found`}</span></div>
    <ul {id} role="listbox" aria-label="Matching files" aria-busy={busy}>
      {#each results as file, index (file.id)}
        <li id="{id}-{file.id}" role="option" aria-selected={active === index} class:active={active === index} onpointermove={() => active = index} onpointerdown={(event) => event.preventDefault()} onclick={() => choose(file)} onkeydown={() => {}}>
          <Icon name={fileIcon(file.mimeType, file.name)} size={18} /><span class="suggestion-name truncate">{file.name}</span><span class="suggestion-size numeric">{file.mimeType === FOLDER_MIME ? 'Folder' : bytes(file.size)}</span>
        </li>
      {/each}
    </ul>
    {#if !results.length && !busy && !error}<p class="suggestion-empty">No matching files in this drive. Try another name, or open all results to use filters.</p>{/if}
    {#if error}<div class="suggestion-error" role="alert"><p>{error} Open all results to retry your search.</p></div>{/if}
    <button class="suggestion-all" type="button" tabindex="-1" onpointerdown={(event) => event.preventDefault()} onclick={allResults}><span>View all results</span><span class="cluster small">Enter<Icon name="chevron" size={14} /></span></button>
    {/if}
  </div>
{/if}

<style>
  .search-suggestions { z-index: var(--layer-popover); width: min(27rem, calc(100vw - 1rem)); display: flex; flex-direction: column; overflow: hidden; border: 1px solid var(--line-strong); border-radius: var(--radius); background: var(--surface-float); box-shadow: var(--shadow-float); }
  .suggestion-heading { display: flex; justify-content: space-between; gap: var(--space-3); padding: var(--space-3); color: var(--text-muted); font-size: var(--text-xs); }
  .suggestion-heading > span:last-child { flex-shrink: 0; font-size: inherit; }
  ul { list-style: none; margin: 0; padding: 0 var(--space-1) var(--space-1); overflow-y: auto; min-height: 0; }
  li { display: flex; align-items: center; gap: var(--space-3); min-height: 2.75rem; padding: var(--space-2) var(--space-3); border-radius: var(--radius-sm); cursor: pointer; color: var(--text); font-size: var(--text-small); }
  li.active { background: var(--selected); }
  .suggestion-name { flex: 1; min-width: 0; }
  .suggestion-size { color: var(--text-muted); font-size: var(--text-xs); flex-shrink: 0; }
  .suggestion-empty { padding: var(--space-3); font-size: var(--text-small); }
  .suggestion-error { padding: var(--space-3); font-size: var(--text-small); color: var(--danger); background: var(--danger-soft); }
  .suggestion-error p { color: inherit; }
  .suggestion-all { display: flex; align-items: center; justify-content: space-between; gap: var(--space-3); width: 100%; flex-shrink: 0; min-height: 2.75rem; padding: var(--space-3); border: 0; border-top: 1px solid var(--line); border-radius: 0; background: var(--surface-raised); box-shadow: none; text-align: left; font-size: var(--text-small); }
  .suggestion-all:hover { background: var(--hover); }
</style>
