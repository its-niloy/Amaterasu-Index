<script lang="ts">
  import type { Paragraph, Sheet, Slide } from '../lib/office';
  import type { OfficeKind } from '../lib/office-kind';
  import { message } from '../lib/api';
  /** Word, Excel and PowerPoint files, drawn in the browser. The file never goes to another service. */
  let { src, kind, name }: { src: string; kind: OfficeKind; name: string } = $props();
  const MAX = 40 * 1024 * 1024;
  let error = $state(''), busy = $state(true), frame = $state<HTMLIFrameElement | null>(null), word = $state.raw<ArrayBuffer | null>(null), pageWidth = $state(0), room = $state(0);
  let sheets = $state.raw<{ name: string; read: () => Promise<Sheet> }[]>([]), sheet = $state.raw<Sheet | null>(null), tab = $state(0);
  let slides = $state.raw<Slide[]>([]), deck = $state.raw({ ratio: 16 / 9, count: 0 });
  $effect(() => {
    const address = src, type = kind, controller = new AbortController(), { signal } = controller;
    error = ''; busy = true; word = null; pageWidth = 0; sheets = []; sheet = null; slides = [];
    (async () => {
      const response = await fetch(address, { signal }); if (!response.ok) throw new Error('This file could not be loaded. Try again, or download it.');
      if (Number(response.headers.get('Content-Length') || 0) > MAX) { await response.body?.cancel(); throw new Error('This file is larger than the 40 MiB preview limit. Download it to read it.'); }
      const data = await response.arrayBuffer(), office = await import('../lib/office'); if (signal.aborted) return;
      if (type === 'word') { word = data; return; }
      const pack = await office.openPackage(data);
      if (type === 'sheet') { const found = await office.readWorkbook(pack); if (!signal.aborted) { sheets = found; await choose(0); } return; }
      const show = await office.readSlides(pack); deck = show;
      for (const read of show.slides) { const slide = await read(); if (signal.aborted) return; slides = [...slides, slide]; busy = false; }
    })().catch(e => { if (!signal.aborted) error = message(e); }).finally(() => { if (!signal.aborted && type !== 'word') busy = false; });
    return () => controller.abort();
  });
  $effect(() => { const data = word, doc = frame?.contentDocument; if (data && doc) import('../lib/office').then(office => office.drawWord(data, doc)).then(width => pageWidth = width).catch(e => error = message(e)).finally(() => busy = false); });
  // A Word page has a fixed width, so it shrinks to fit a narrow screen.
  $effect(() => { const body = frame?.contentDocument?.body; if (body && pageWidth && room) body.style.zoom = String(Math.min(1, room / pageWidth)); });
  async function choose(index: number) {
    const list = sheets; tab = index;
    // A large sheet can finish after the next one was picked.
    try { const next = (await list[index]?.read()) ?? null; if (tab === index && sheets === list) { sheet = next; document.getElementById('sheet-scroll')?.scrollTo(0, 0); } }
    catch (e) { if (tab === index && sheets === list) error = message(e); }
  }
  const letters = (i: number): string => (i >= 26 ? letters(Math.floor(i / 26) - 1) : '') + String.fromCharCode(65 + i % 26);
  const percent = (value: number) => value * 100 + '%';
</script>
{#snippet paragraphs(list: Paragraph[])}{#each list as p}<p style:text-align={p.align} style:padding-left="{p.indent * 100}cqw">{#if p.bullet}<span class="bullet" style:font-size="{(p.runs[0]?.size || 0.02) * 100}cqw">{p.bullet}</span>{/if}{#each p.runs as run}<span style:font-size="{run.size * 100}cqw" style:font-weight={run.bold ? 700 : undefined} style:font-style={run.italic ? 'italic' : undefined} style:text-decoration={run.underline ? 'underline' : undefined} style:color={run.color}>{run.text}</span>{:else}<br />{/each}</p>{/each}{/snippet}
<div class="office" data-kind={kind} bind:clientWidth={room}>
  {#if error}<p class="feedback" data-tone="danger" role="alert">{error}</p>
  {:else}
    {#if busy}<div class="loading-state" role="status"><span class="spinner"></span>Opening this file…</div>{/if}
    {#if word}<iframe bind:this={frame} title={'Preview of ' + name} sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox" class="document-preview" class:waiting={busy}></iframe>{/if}
    {#if sheet}
      {#if sheets.length > 1}<div class="sheet-tabs" role="group" aria-label="Sheets">{#each sheets as item, i}<button type="button" class="btn-quiet" aria-pressed={tab === i} onclick={() => void choose(i)}>{item.name}</button>{/each}</div>{/if}
      <!-- svelte-ignore a11y_no_noninteractive_tabindex (keyboard users need to scroll it) -->
      <div class="sheet" id="sheet-scroll" tabindex="0" role="region" aria-label={sheet.name}>
        {#if sheet.rows.length}<table class="numeric"><thead><tr><th scope="col"><span class="visually-hidden">Row</span></th>{#each { length: sheet.columns } as _, i}<th scope="col">{letters(i)}</th>{/each}</tr></thead><tbody>{#each sheet.rows as row (row.number)}<tr><th scope="row">{row.number}</th>{#each row.cells as cell}<td colspan={cell.span} class:number={cell.number} class:bold={cell.bold}>{cell.text}</td>{/each}</tr>{/each}</tbody></table>{:else}<p class="muted sheet-note">This sheet is empty.</p>{/if}
      </div>
      {#if sheet.cut}<p class="small muted sheet-note">Only the first 2,000 rows and 100 columns are shown. Download the file to see the rest.</p>{/if}
    {/if}
    {#if slides.length}
      <ol class="slides">{#each slides as slide, i}<li><div class="slide" style:aspect-ratio={deck.ratio} style:background={slide.background}>{#each slide.boxes as box}<div class="slide-box" style:left={percent(box.x)} style:top={percent(box.y)} style:width={percent(box.w)} style:height={percent(box.h)} style:rotate={box.turn ? box.turn + 'deg' : undefined} style:background={box.fill} style:border-color={box.line || 'transparent'} style:border-radius={box.round} style:justify-content={box.anchor}>{#if box.image}<img src={box.image} alt="" />{/if}{#if box.table}<table><colgroup>{#each box.table.widths as width}<col style:width={percent(width)} />{/each}</colgroup><tbody>{#each box.table.rows as row}<tr>{#each row as cell}<td>{@render paragraphs(cell)}</td>{/each}</tr>{/each}</tbody></table>{:else}{@render paragraphs(box.text)}{/if}</div>{/each}</div><span class="small muted numeric">{i + 1} of {deck.count}</span></li>{/each}</ol>
    {/if}
  {/if}
</div>
<style>
  .office { min-width: 0; align-self: stretch; display: flex; flex-direction: column; }
  .office > .feedback { margin: var(--space-4); }
  iframe { background: #fff; color-scheme: light; }
  iframe.waiting { visibility: hidden; height: 0; }
  .sheet-tabs { display: flex; gap: var(--space-2); padding: var(--space-3); overflow-x: auto; border-bottom: 1px solid var(--line); }
  .sheet-tabs button { flex-shrink: 0; }
  .sheet-tabs button[aria-pressed="true"] { background: var(--selected); color: var(--text); }
  .sheet { overflow: auto; max-height: 75svh; }
  .sheet table { border-collapse: separate; border-spacing: 0; font-size: var(--text-small); }
  .sheet :is(th, td) { padding: var(--space-1) var(--space-3); border-right: 1px solid var(--line); border-bottom: 1px solid var(--line); text-align: left; white-space: pre-wrap; max-width: 28rem; min-width: 4rem; vertical-align: top; }
  .sheet th { position: sticky; background: var(--surface-sunken); color: var(--text-muted); font-weight: 500; text-align: center; min-width: 2.5rem; }
  .sheet thead th { top: 0; z-index: 1; }
  .sheet tbody th { left: 0; }
  .sheet thead th:first-child { left: 0; z-index: 2; }
  .sheet .number { text-align: right; white-space: nowrap; }
  .sheet .bold { font-weight: 650; }
  .sheet-note { padding: var(--space-3) var(--space-4); }
  .slides { list-style: none; margin: 0; padding: var(--space-4); display: grid; gap: var(--space-5); max-height: 75svh; overflow-y: auto; }
  .slides li { display: grid; gap: var(--space-2); justify-items: center; }
  .slide { position: relative; width: 100%; container-type: inline-size; overflow: hidden; color: #000; border-radius: var(--radius-xs); box-shadow: 0 0 0 1px var(--line); font-family: Arial, Helvetica, sans-serif; line-height: 1.15; }
  .slide-box { position: absolute; display: flex; flex-direction: column; padding: .4cqw .75cqw; border: .1cqw solid transparent; box-sizing: border-box; }
  .slide-box img { position: absolute; inset: 0; width: 100%; height: 100%; }
  .slide-box p { color: inherit; max-width: none; margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; font-size: 1.5cqw; }
  .slide-box p + p { margin-top: .4cqw; }
  .slide-box table { width: 100%; border-collapse: collapse; table-layout: fixed; }
  .slide-box td { border: .08cqw solid #999; padding: .3cqw .6cqw; vertical-align: top; }
  .bullet { margin-right: .6cqw; }
</style>
