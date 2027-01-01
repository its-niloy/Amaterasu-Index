<script lang="ts">
  import { tick, untrack } from 'svelte';
  import { api, canDownload, currentDrive, downloadUrl, itemUrl, message } from '../lib/api';
  import { bytes, date } from '../lib/format';
  import { phone } from '../lib/phone';
  import { appState, invalidateDirectory, navigate, refreshQuota, toast } from '../lib/stores.svelte';
  import { Scan, eachFile, kept, largest, layout, lineage, sorted, type MapBox, type MapNode } from '../lib/storage-map';
  import CopyButton from '../ui/CopyButton.svelte';
  import EmptyState from '../ui/EmptyState.svelte';
  import Icon, { fileIcon } from '../ui/Icon.svelte';
  import Modal from '../ui/Modal.svelte';

  type Kind = 'video' | 'image' | 'audio' | 'archive' | 'other';
  const KINDS: Record<string, Kind> = { film: 'video', image: 'image', music: 'audio', archive: 'archive' };
  const WORDS: Record<Kind, string> = { video: 'Video', image: 'Image', audio: 'Audio', archive: 'Archive', other: 'File' };
  const MAX_TYPES = 100;
  const uid = $props.id(), coarse = matchMedia('(pointer: coarse)').matches, ROW = coarse ? 44 : 34, count = (n: number) => n.toLocaleString(), files = (n: number) => `${count(n)} ${n === 1 ? 'file' : 'files'}`;
  const calm = matchMedia('(prefers-reduced-motion: reduce)');

  const allowed = $derived(!!appState.config?.admin), canManage = $derived(allowed && !appState.config?.readOnly);
  const folderId = $derived(appState.url.searchParams.get('id') || ''), path = $derived(appState.url.searchParams.get('path') || '/');
  const key = $derived(allowed && !phone.current ? [appState.drive, path, folderId].join('\0') : '');

  // The tree is large and changes in place, so it stays outside Svelte's proxies; `version` marks each redraw.
  let version = $state(0), scan = $state.raw<Scan | null>(null), zoomed = $state.raw<MapNode | null>(null), picked = $state.raw<MapNode | null>(null), hover = $state.raw<MapNode | null>(null);
  let filter = $state(''), tab = $state<'tree' | 'files'>('tree'), said = $state(''), open = $state.raw(new Set<MapNode>()), timer = 0;
  const redraw = () => { clearTimeout(timer); timer = 0; version++; };
  // Pages arrive several times a second; large drives would spend all their time redrawing.
  const arrived = () => { if (!scan?.running) redraw(); else timer ||= window.setTimeout(redraw, 400); };
  function begin() {
    kept.scan?.stop(); const drive = currentDrive();
    scan = kept.scan = new Scan({ path, folderId }, (body, signal) => api.scan(body, drive, signal)); kept.key = key;
    zoomed = picked = hover = null; filter = ''; open = new Set(); scan.onchange = arrived; void scan.run(); redraw();
  }
  $effect(() => {
    const current = key; if (!current) return;
    untrack(() => {
      appState.breadcrumbs = [];
      // Coming back from a preview shows the finished scan as it was left.
      if (kept.key !== current || !kept.scan) return begin();
      scan = kept.scan; scan.onchange = arrived; ({ zoomed, picked, filter, tab, open } = kept.view!); redraw(); void reveal();
    });
    return () => { kept.view = { zoomed, picked, filter, tab, open }; if (scan) scan.onchange = () => {}; clearTimeout(timer); timer = 0; };
  });

  const root = $derived.by(() => { void version; return scan?.root || null; });
  const status = $derived.by(() => { void version; return { running: !!scan?.running, error: scan?.error || '', unread: scan?.unread || 0, size: root?.size || 0, files: root?.files || 0 }; });
  const partial = $derived(!status.running && status.unread > 0);
  const view = $derived(zoomed || root), item = $derived(picked || view), itemSize = $derived.by(() => { void version; return item ? bytes(item.size) + (item.kids ? ', ' + files(item.files) : '') : ''; });

  // The first file of a type decides its colour, so the list and the map always agree.
  const kinds = new Map<string, Kind>();
  function kindOf(node: MapNode) { let kind = kinds.get(node.type); if (!kind) kinds.set(node.type, kind = KINDS[fileIcon(node.file.mimeType, node.file.name)] || 'other'); return kind; }
  const types = $derived.by(() => {
    void version; const sums = new Map<string, { type: string; kind: Kind; size: number }>();
    if (root) eachFile(root, n => { const sum = sums.get(n.type); if (sum) sum.size += n.size; else sums.set(n.type, { type: n.type, kind: kindOf(n), size: n.size }); });
    return [...sums.values()].sort((a, b) => b.size - a.size);
  });

  /* ── List ── Only the rows in view are on the page, so a folder with 50,000 files still scrolls. */
  let scroller = $state<HTMLElement>(), scrollTop = $state(0), listHeight = $state(0);
  const rows = $derived.by(() => {
    void version; const list: { node: MapNode; depth: number; expanded: boolean }[] = [];
    if (!root) return list;
    if (tab === 'files') return largest(root, filter).map(node => ({ node, depth: 0, expanded: false }));
    const add = (node: MapNode, depth: number) => { const expanded = !!node.kids && (!depth || open.has(node)); list.push({ node, depth, expanded }); if (expanded) for (const kid of sorted(node)) add(kid, depth + 1); };
    add(root, 0); return list;
  });
  const first = $derived(Math.max(0, Math.min(Math.floor(scrollTop / ROW), rows.length) - 8)), shown = $derived(rows.slice(first, first + Math.ceil(listHeight / ROW) + 16));
  const active = $derived(rows.some(r => r.node === picked) ? picked : rows[0]?.node);
  const rowId = (node: MapNode) => `${uid}-${node.file.id}`;
  const share = (node: MapNode) => { const whole = tab === 'tree' ? node.parent : root; return whole ? whole.size ? node.size / whole.size * 100 : 0 : 100; };
  async function reveal() {
    await tick(); if (!scroller || !picked) return;
    const top = rows.findIndex(r => r.node === picked) * ROW, head = ROW;
    if (top >= 0 && (top < scroller.scrollTop || top + ROW + head > scroller.scrollTop + listHeight)) scroller.scrollTop = Math.max(0, top - (listHeight - head) / 2);
  }
  function toggle(node: MapNode) { if (!open.delete(node)) open.add(node); version++; }

  /** Selecting anywhere updates the list, the bar and the map together. */
  function pick(node: MapNode | null, fromMap = false) {
    picked = node; if (!node) return;
    const chain = lineage(node); for (const parent of chain.slice(0, -1)) open.add(parent);
    if (zoomed && !chain.includes(zoomed)) zoomed = null;
    if (fromMap) said = `${node.file.name}, ${bytes(node.size)}`;
    version++; void reveal();
  }
  function goTo(node: MapNode | null | undefined) {
    if (!node?.kids || !view) return;
    picked = hover = null; open.add(node); version++;
    if (node === view) return;
    const inward = lineage(node).includes(view), from = view, before = boxes.find(b => b.node === node);
    zoomed = node.parent ? node : null;
    const box = inward ? before : boxes.find(b => b.node === from);
    move = box && !calm.matches ? { box, inward, start: performance.now() } : null;
  }

  /* ── Addresses ── */
  const twin = (node: MapNode) => !!node.parent?.kids!.some(kid => kid !== node && kid.file.name === node.file.name);
  /** The item as the rest of the app knows it, with its address. Same-named items carry their ID. */
  function located(node: MapNode) {
    const chain = lineage(node), tail = chain.slice(1).map(n => encodeURIComponent(n.file.name)).join('/');
    return { ...node.file, path: scan!.path + tail + (node.kids && tail ? '/' : ''), drive: appState.drive, duplicate: !!folderId || chain.some(twin) };
  }
  const enter = (node: MapNode) => node.kids ? goTo(node) : navigate(itemUrl(located(node)));

  /* ── Map ── */
  let canvas = $state<HTMLCanvasElement>(), probe = $state<HTMLElement>(), width = $state(0), height = $state(0), pointer = $state({ x: 0, y: 0 });
  const boxes = $derived.by(() => { void version; return view && width && height ? layout(view, width, height) : []; });
  let base: HTMLCanvasElement | undefined, frame = 0, ink = { ground: '', focus: '' }, move: { box: MapBox; inward: boolean; start: number } | null = null;
  const reader = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
  /** A design token as the canvas needs it, in the current theme, with the label colour that reads best on it. */
  function colour(token: string) {
    probe!.style.color = `var(${token})`; reader.clearRect(0, 0, 1, 1); reader.fillStyle = getComputedStyle(probe!).color; reader.fillRect(0, 0, 1, 1);
    const [r, g, b] = reader.getImageData(0, 0, 1, 1).data, light = [r, g, b].reduce((sum, v, i) => sum + (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4) * [0.2126, 0.7152, 0.0722][i], 0);
    return { css: `rgb(${r} ${g} ${b})`, ink: 1.05 / (light + 0.05) > (light + 0.05) / 0.0535 ? '#fff' : '#0e0e0e' };
  }
  function fit(ctx: CanvasRenderingContext2D, text: string, room: number) {
    if (ctx.measureText(text).width <= room) return text;
    let low = 0, high = text.length;
    while (low < high) { const mid = (low + high + 1) >> 1; if (ctx.measureText(text.slice(0, mid) + '…').width <= room) low = mid; else high = mid - 1; }
    return low > 2 ? text.slice(0, low) + '…' : '';
  }
  /** Draws every box once, off screen. Hovering and zooming then only copy the picture. */
  function draw() {
    const scale = devicePixelRatio || 1, family = getComputedStyle(canvas!).fontFamily; base ||= document.createElement('canvas');
    base.width = Math.round(width * scale); base.height = Math.round(height * scale);
    const ctx = base.getContext('2d')!, fill = { video: colour('--map-video'), image: colour('--map-image'), audio: colour('--map-audio'), archive: colour('--map-archive'), other: colour('--map-other') };
    const folders = [colour('--map-folder').css, colour('--map-folder-alt').css], dim = colour('--map-dimmed').css, text = colour('--text').css, soft = colour('--text-secondary').css, font = (weight: number) => `${weight} 11.5px ${family}`;
    ink = { ground: colour('--surface-sunken').css, focus: colour('--focus').css };
    ctx.scale(scale, scale); ctx.fillStyle = ink.ground; ctx.fillRect(0, 0, width, height); ctx.textBaseline = 'middle';
    for (const box of boxes) {
      const { node } = box, x = box.x + 0.5, y = box.y + 0.5, w = box.w - 1, h = box.h - 1;
      ctx.beginPath(); ctx.roundRect(x, y, w, h, Math.min(5, w / 5, h / 5));
      if (node.kids && !box.rest?.type) {
        ctx.fillStyle = folders[box.depth % 2]; ctx.fill(); if (!box.head) continue;
        ctx.font = font(460); const size = bytes(node.size), taken = ctx.measureText(size).width, room = w - 14, both = room > taken + 60;
        if (both) { ctx.fillStyle = soft; ctx.textAlign = 'right'; ctx.fillText(size, x + w - 7, y + 10.5); ctx.textAlign = 'left'; }
        ctx.font = font(560); ctx.fillStyle = text; ctx.fillText(fit(ctx, node.file.name, both ? room - taken - 8 : room), x + 7, y + 10.5);
        continue;
      }
      const shown = box.rest || node, on = !filter || filter === shown.type, tone = fill[kindOf(shown)];
      ctx.fillStyle = on ? tone.css : dim; ctx.fill(); if (!on) continue;
      if (w > 10 && h > 10) { const shade = ctx.createLinearGradient(0, y, 0, y + h); shade.addColorStop(0, 'rgb(255 255 255 / .13)'); shade.addColorStop(1, 'rgb(0 0 0 / .1)'); ctx.fillStyle = shade; ctx.fill(); }
      if (!box.rest && w > 54 && h > 24) { ctx.fillStyle = tone.ink; ctx.font = font(540); ctx.fillText(fit(ctx, node.file.name, w - 14), x + 7, y + 13); if (h > 42) { ctx.font = font(460); ctx.fillText(fit(ctx, bytes(node.size), w - 14), x + 7, y + 29); } }
    }
  }
  function show() {
    cancelAnimationFrame(frame); if (!canvas || !base) return;
    const scale = devicePixelRatio || 1, ctx = canvas.getContext('2d')!;
    if (canvas.width !== base.width || canvas.height !== base.height) { canvas.width = base.width; canvas.height = base.height; }
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.fillStyle = ink.ground; ctx.fillRect(0, 0, canvas.width, canvas.height);
    const passed = move ? Math.min(1, (performance.now() - move.start) / 260) : 1;
    if (move && passed < 1) {
      const { box: b, inward } = move, ease = 1 - (1 - passed) ** 4, mix = (from: number, to: number) => from + (to - from) * ease;
      const [x, y, sx, sy] = inward ? [b.x, b.y, b.w / width, b.h / height] : [-b.x * width / b.w, -b.y * height / b.h, width / b.w, height / b.h];
      ctx.setTransform(mix(sx, 1), 0, 0, mix(sy, 1), mix(x, 0) * scale, mix(y, 0) * scale); ctx.drawImage(base, 0, 0);
      frame = requestAnimationFrame(show); return;
    }
    move = null; ctx.drawImage(base, 0, 0); ctx.setTransform(scale, 0, 0, scale, 0, 0);
    for (const [node, line] of [[hover, 1.5], [picked, 2.5]] as const) {
      const b = node && boxes.find(box => box.node === node && !box.rest); if (!b) continue;
      const inset = line / 2 + 0.5; ctx.beginPath(); ctx.roundRect(b.x + inset, b.y + inset, Math.max(1, b.w - 2 * inset), Math.max(1, b.h - 2 * inset), 4);
      ctx.lineWidth = line + 2; ctx.strokeStyle = ink.ground; ctx.stroke(); ctx.lineWidth = line; ctx.strokeStyle = ink.focus; ctx.stroke();
    }
  }
  let fonts = $state(false); void document.fonts.ready.then(() => fonts = true);
  $effect(() => { void [boxes, filter, appState.scheme, fonts]; if (canvas && width && height) { draw(); untrack(show); } });
  $effect(() => { void [hover, picked]; untrack(show); });
  $effect(() => () => cancelAnimationFrame(frame));

  function at(event: MouseEvent) {
    const area = canvas!.getBoundingClientRect(), x = event.clientX - area.left, y = event.clientY - area.top; pointer = { x, y };
    const node = boxes.findLast(b => x >= b.x && x < b.x + b.w && y >= b.y && y < b.y + b.h)?.node;
    return node && node !== view ? node : null;
  }
  function zoomAt(event: MouseEvent) {
    // Zooms to the nearest folder around the pointer whose name can be read, or else the outermost one.
    let node = at(event); while (node && node.parent !== view && !(node.kids && boxes.find(b => b.node === node)?.head)) node = node.parent;
    goTo(node);
  }
  function neighbour(dx: number, dy: number) {
    const from = boxes.find(b => b.node === picked && !b.rest); if (!from) return boxes.find(b => !b.rest)?.node || null;
    const cx = from.x + from.w / 2, cy = from.y + from.h / 2; let best: MapNode | null = picked, nearest = Infinity;
    for (const b of boxes) {
      if (b === from || b.rest || !b.node.kids !== !from.node.kids || Math.min(b.w, b.h) < 6) continue;
      const x = b.x + b.w / 2 - cx, y = b.y + b.h / 2 - cy, ahead = x * dx + y * dy, distance = ahead + 2 * (Math.abs(x * dy) + Math.abs(y * dx));
      if (ahead > 1 && distance < nearest) { nearest = distance; best = b.node; }
    }
    return best;
  }
  const ARROWS: Record<string, [number, number]> = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowDown: [0, 1], ArrowUp: [0, -1] };
  function mapKeys(event: KeyboardEvent) {
    const act = event.key === 'Enter' ? picked && (() => enter(picked!)) : event.key === 'Backspace' ? () => goTo(view?.parent) : event.key === 'Escape' ? () => pick(null) : event.key === 'Delete' ? () => ask(picked) : ARROWS[event.key] && (() => pick(neighbour(...ARROWS[event.key]), true));
    if (act && !event.ctrlKey && !event.metaKey && !event.altKey) { event.preventDefault(); act(); }
  }
  const rowAt = (event: Event) => { const row = (event.target as Element).closest<HTMLElement>('[data-row]'); return row ? rows[Number(row.dataset.row)]?.node : undefined; };
  function treeClick(event: MouseEvent) { const node = rowAt(event); if (!node) return; if (node.kids && node.parent && (event.target as Element).closest('.twist')) toggle(node); else pick(node); }
  function treeKeys(event: KeyboardEvent) {
    const index = rows.findIndex(r => r.node === active), node = active; if (!node || event.ctrlKey || event.metaKey || event.altKey) return;
    const to = (i: number) => { const row = rows[Math.max(0, Math.min(rows.length - 1, i))]; if (row) pick(row.node); }, page = Math.max(1, Math.floor(listHeight / ROW) - 2);
    const keys: Record<string, () => void> = {
      ArrowDown: () => to(picked ? index + 1 : 0), ArrowUp: () => to(index - 1), Home: () => to(0), End: () => to(rows.length - 1), PageDown: () => to(index + page), PageUp: () => to(index - page),
      ArrowRight: () => { if (!node.kids) return; if (!node.parent || open.has(node)) to(index + 1); else { picked = node; toggle(node); } },
      ArrowLeft: () => { if (node.kids && node.parent && open.has(node)) { picked = node; toggle(node); } else if (node.parent && tab === 'tree') pick(node.parent); },
      Enter: () => enter(node), Backspace: () => goTo(view?.parent), Delete: () => ask(node)
    };
    if (keys[event.key]) { event.preventDefault(); keys[event.key](); }
  }
  function changeTab(next: typeof tab) { tab = next; if (scroller) scroller.scrollTop = 0; void reveal(); }

  /* ── Trash ── */
  let asking = $state.raw<MapNode | null>(null), saving = $state(false), trashError = $state('');
  /** Why this item can't be trashed now: empty when it can. Keyboard and button share it. */
  const blocked = (node: MapNode) => node.file.capabilities?.canTrash === false ? 'Drive does not allow trashing this item' : node.kids && status.running ? 'Available when the scan finishes and folder totals are final' : '';
  function ask(node: MapNode | null) { if (!node?.parent || !canManage || blocked(node)) return; picked = asking = node; trashError = ''; }
  async function trash() {
    const node = asking, current = scan; if (!node?.parent || !current || saving) return; saving = true; trashError = '';
    try {
      const [result] = await api.batch('trash', located(node.parent).path, [node.file.id], undefined, node.parent.file.id);
      if (!result.ok) { trashError = result.error || 'Drive could not move this item to trash.'; return; }
      if (zoomed && lineage(zoomed).includes(node)) zoomed = node.parent.parent ? node.parent : null;
      current.remove(node); asking = picked = hover = null; version++;
      toast(`“${node.file.name}” moved to trash.`); invalidateDirectory(); void refreshQuota();
    } catch (e) { trashError = message(e); } finally { saving = false; }
  }
</script>
<div class="page storage" style:--row="{ROW}px">
  <header class="page-head"><h1>Storage map</h1></header>
  {#if phone.current}<section class="panel"><EmptyState icon="storage" title="Storage map needs a bigger screen" description="Open this page on a tablet or computer to see what takes up space."><a class="btn btn-primary" href="/">Browse files</a></EmptyState></section>
  {:else if !appState.config}<div class="loading-state" role="status"><span class="spinner"></span>Loading…</div>
  {:else if !allowed}<section class="panel"><EmptyState icon="shield" title="Sign in to see the storage map" description="An administrator session is required to scan this index."><a class="btn btn-primary" href="/login">Admin sign in</a></EmptyState></section>
  {:else}
    {#if status.error || partial}<div class="feedback map-notice" data-tone={root ? 'warning' : 'danger'} role="alert"><span>{status.error}{#if partial} Scan stopped early. At least {count(status.unread)} {status.unread === 1 ? 'folder was' : 'folders were'} not fully read, so these totals are lower than the real ones.{/if}</span><button type="button" class="btn-quiet" onclick={() => void scan?.run()}>{root ? 'Continue scan' : 'Retry'}</button></div>{/if}
    <p class="visually-hidden" role="status">{status.running ? 'Scanning.' : root ? `${partial ? 'Scan stopped' : 'Scan finished'}: ${bytes(status.size)} in ${files(status.files)}.` : ''}</p>
    <p class="visually-hidden" role="status">{said}</p>
    {#if !root || !item || !view}{#if status.running}<div class="loading-state"><span class="spinner"></span>Reading your files…</div>{/if}
    {:else}
    <section class="panel storage-panel" aria-label="Storage explorer">
      <div class="storage-top">
        <div class="storage-pane">
          <div class="storage-head"><div class="segmented" role="group" aria-label="List"><button type="button" aria-pressed={tab === 'tree'} onclick={() => changeTab('tree')}>Folders</button><button type="button" aria-pressed={tab === 'files'} onclick={() => changeTab('files')}>Largest files</button></div>
            <div class="storage-status">{#if status.running}<span class="spinner"></span><span>{files(status.files)} found</span><button type="button" class="btn-quiet" onclick={() => scan?.stop()}>Stop</button>{:else}<span>{bytes(status.size)} in {files(status.files)}</span><button type="button" class="btn-quiet" onclick={begin}><Icon name="refresh" size={16} />Scan again</button>{/if}</div></div>
          <div class="storage-scroll tree" class:flat={tab === 'files'} role="treegrid" tabindex="0" aria-label={tab === 'tree' ? 'Files and folders by size' : 'Largest files'} aria-rowcount={rows.length + 1} aria-activedescendant={active ? rowId(active) : undefined}
            bind:this={scroller} bind:clientHeight={listHeight} onscroll={() => scrollTop = scroller!.scrollTop} onclick={treeClick} ondblclick={(e) => { if (!(e.target as Element).closest('.twist')) { const node = rowAt(e); if (node?.kids) goTo(node); } }} onkeydown={treeKeys} onmouseover={(e) => hover = rowAt(e) || null} onfocus={() => {}} onmouseleave={() => hover = null}>
            <div class="tree-row tree-head" role="row" aria-rowindex={1}><span role="columnheader">Name</span><span role="columnheader">Share of {tab === 'tree' ? 'parent' : 'drive'}</span><span role="columnheader">Size</span><span role="columnheader">{tab === 'tree' ? 'Files' : 'Location'}</span><span role="columnheader">Modified</span></div>
            <div role="presentation" style:height="{rows.length * ROW}px" style:padding-top="{first * ROW}px">
              {#each shown as { node, depth, expanded }, i (node.file.id)}
                <div class="tree-row" role="row" id={rowId(node)} data-row={first + i} aria-rowindex={first + i + 2} aria-level={tab === 'tree' ? depth + 1 : undefined} aria-selected={node === picked} aria-expanded={tab === 'tree' && node.kids ? expanded : undefined} class:is-active={node === active}>
                  <span class="tree-name" role="gridcell" style:--d={depth}>{#if tab === 'tree'}<span class="twist">{#if node.kids && depth}<Icon name="chevron" size={14} />{/if}</span>{/if}<span class="kind">{#if node.kids}<Icon name="folder" size={16} />{:else}<i class="swatch" style:--c="var(--map-{kindOf(node)})"></i>{/if}</span><span title={node.file.name}>{node.file.name}</span></span>
                  <span class="share" role="gridcell"><i style:--w="{share(node)}%"></i>{share(node).toFixed(1)}%</span>
                  <span role="gridcell">{bytes(node.size)}</span>
                  <span role="gridcell">{tab === 'files' ? lineage(node).slice(1, -1).map(n => n.file.name).join(' / ') : node.kids ? count(node.files) : ''}</span>
                  <span role="gridcell">{date(node.modified)}</span>
                </div>
              {/each}
            </div>
          </div>
        </div>
        <div class="storage-pane"><div class="storage-head"><h2>File types</h2>{#if filter}<button type="button" class="btn-link" onclick={() => filter = ''}>Show all</button>{/if}</div>
          <div class="storage-scroll"><ul class="types" aria-label="Highlight a file type">{#each types.slice(0, MAX_TYPES) as { type, kind, size } (type)}<li><button type="button" aria-pressed={filter === type} onclick={() => filter = filter === type ? '' : type}><i class="swatch" style:--c="var(--map-{kind})"></i><span class="truncate"><b>{type}</b>{type.startsWith('.') ? WORDS[kind] : ''}</span><span>{bytes(size)}</span><em>{(status.size ? size / status.size * 100 : 0).toFixed(1)}%</em></button></li>{/each}</ul>{#if types.length > MAX_TYPES}<p class="small muted types-more">{count(types.length - MAX_TYPES)} smaller types are not listed.</p>{/if}</div></div>
      </div>
      <div class="pick-bar" role="group" aria-label="Selected item">
        <div class="pick-where"><button class="btn-icon" type="button" disabled={!view.parent} onclick={() => goTo(view.parent)} aria-label="Zoom map out to parent folder" title="Zoom out"><Icon name="back" /></button>
          <nav class="trail" aria-label="Location">{#each lineage(item) as node, i (node.file.id)}{#if i}<Icon name="chevron" size={14} />{/if}<button type="button" title={node.file.name} aria-current={node === item ? 'true' : undefined} onclick={() => goTo(node)}><span>{node.file.name}</span></button>{/each}</nav></div>
        <span class="pick-size">{itemSize}</span>
        <div class="pick-actions">{#if item.kids}{#if item !== view}<button type="button" class="btn-primary" onclick={() => goTo(item)}><Icon name="zoom-in" size={16} />Zoom in</button>{/if}<a class="btn btn-quiet" href={itemUrl(located(item))} title="Open folder"><Icon name="folder-open" size={16} /><span>Open folder</span></a>
          {:else}{@const archive = kindOf(item) === 'archive'}{#if !archive}<a class="btn btn-primary" href={itemUrl(located(item))}><Icon name="eye" size={16} />Preview</a>{/if}{#if canDownload(item.file, appState.config)}<a class="btn {archive ? 'btn-primary' : 'btn-quiet'}" href={downloadUrl(located(item))} download title="Download"><Icon name="download" size={16} /><span>Download</span></a>{/if}<a class="btn btn-quiet" href={itemUrl(located(item.parent!))} title="Open folder"><Icon name="folder-open" size={16} /><span>Open folder</span></a>{/if}
          <CopyButton value={location.origin + itemUrl(located(item))} />
          {#if canManage && item.parent}<button class="btn-danger-quiet" type="button" disabled={!!blocked(item)} title={blocked(item) || 'Move to trash'} onclick={() => ask(item)}><Icon name="trash" size={16} />Trash</button>{/if}</div>
      </div>
      <div class="map-stage"><i hidden bind:this={probe}></i>
        <!-- svelte-ignore a11y_no_interactive_element_to_noninteractive_role (the canvas handles its own arrow keys) -->
        <canvas bind:this={canvas} bind:clientWidth={width} bind:clientHeight={height} tabindex="0" role="application" aria-label="Map of files by size. Use arrow keys to move between boxes, Enter to zoom into a folder or preview a file, and Backspace to zoom out. The same items are in the list above the map."
          onpointermove={(e) => { if (e.pointerType !== 'touch') hover = at(e); }} onpointerleave={() => hover = null} onclick={(e) => { const node = at(e); if (node) pick(node, true); }} ondblclick={zoomAt} onkeydown={mapKeys}></canvas>
        {#if !status.running && !view.size}<p class="map-empty small muted">Nothing in this folder takes up space.</p>{/if}
        {#if hover && boxes.length && canvas?.matches(':hover')}<div class="map-tip" style:left={pointer.x < width / 2 ? pointer.x + 22 + 'px' : 'auto'} style:right={pointer.x < width / 2 ? 'auto' : width - pointer.x + 16 + 'px'} style:top={pointer.y < height / 2 ? pointer.y + 26 + 'px' : 'auto'} style:bottom={pointer.y < height / 2 ? 'auto' : height - pointer.y + 16 + 'px'}><strong>{hover.file.name}</strong>{bytes(hover.size)}, in {lineage(hover).slice(0, -1).map(n => n.file.name).join(' / ')}</div>{/if}
      </div>
    </section>{/if}
  {/if}
</div>
{#if asking}
  <Modal title="Move to trash" onclose={() => { if (!saving) asking = null; }}>
    {#if asking.kids}<p>“{asking.file.name}” and everything in it will move to Google Drive’s trash: <strong>{partial ? 'at least ' : ''}{files(asking.files)}, {bytes(asking.size)}</strong>.</p>{:else}<p>“{asking.file.name}” (<strong>{bytes(asking.size)}</strong>) will move to Google Drive’s trash.</p>{/if}
    <p class="small muted">You can restore it from Google Drive for 30 days. The space is freed when the trash is emptied.</p>
    {#if trashError}<p class="feedback" data-tone="danger" role="alert">{trashError}</p>{/if}
    {#snippet actions()}<button class="btn-quiet" type="button" disabled={saving} onclick={() => asking = null}>Cancel</button><button class="btn-danger" type="button" disabled={saving} onclick={trash}>{saving ? 'Moving…' : 'Move to trash'}</button>{/snippet}
  </Modal>
{/if}
