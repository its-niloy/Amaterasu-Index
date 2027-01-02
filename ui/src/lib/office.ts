import JSZip from 'jszip';
// Reads Excel and PowerPoint files into plain data for the page to draw. Word files go to docx-preview.
// Loaded only when someone opens an Office file. Nothing from the file is ever treated as HTML.

// ── Shared: the zip package and its links ───────────────────────────────────
const parse = (text: string) => new DOMParser().parseFromString(text, 'application/xml');
// Prefixes vary between programs, so elements are always matched by their local name.
const all = (node: Element | Document, name: string) => [...node.getElementsByTagNameNS('*', name)];
const one = (node: Element | Document | null | undefined, name: string) => node?.getElementsByTagNameNS('*', name)[0] ?? null;
const kids = (node: Element | null | undefined, name?: string) => [...node?.children ?? []].filter(c => !name || c.localName === name);
const kid = (node: Element | null | undefined, ...path: string[]) => path.reduce<Element | null>((at, name) => kids(at, name)[0] ?? null, node ?? null);
const relation = (node: Element | null, name = 'id') => node?.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', name) ?? '';
class Package {
  private docs = new Map<string, Promise<Document | null>>();
  constructor(readonly zip: JSZip) {}
  xml(path: string) { let doc = this.docs.get(path); if (!doc) this.docs.set(path, doc = this.zip.file(path)?.async('string').then(parse) ?? Promise.resolve(null)); return doc; }
  /** What a part links to, by ID, with full paths. */
  async links(path: string) {
    const slash = path.lastIndexOf('/'), dir = path.slice(0, slash + 1), doc = await this.xml(`${dir}_rels/${path.slice(slash + 1)}.rels`);
    return new Map(doc ? all(doc, 'Relationship').filter(r => r.getAttribute('TargetMode') !== 'External').map(r => [r.getAttribute('Id')!, { type: r.getAttribute('Type')!.split('/').at(-1)!, path: new URL(r.getAttribute('Target')!, 'https://x/' + dir).pathname.slice(1) }]) : []);
  }
}
export async function openPackage(data: ArrayBuffer) { try { return new Package(await JSZip.loadAsync(data)); } catch { throw new Error('This file is damaged or protected with a password, so it can’t be shown here.'); } }

// ── Excel ────────────────────────────────────────────────────────────────────
export interface Cell { text: string; number?: boolean; bold?: boolean; span?: number }
export interface Sheet { name: string; rows: { number: number; cells: Cell[] }[]; columns: number; cut: boolean }
const MAX_ROWS = 2000, MAX_COLUMNS = 100;
const BUILT_IN: Record<number, string> = { 1: '0', 2: '0.00', 3: '#,##0', 4: '#,##0.00', 9: '0%', 10: '0.00%', 11: '0.00E+00', 14: 'yyyy-mm-dd', 15: 'd-mmm-yy', 16: 'd-mmm', 17: 'mmm-yy', 18: 'h:mm', 19: 'h:mm:ss', 20: 'h:mm', 21: 'h:mm:ss', 22: 'yyyy-mm-dd h:mm', 37: '#,##0', 38: '#,##0', 39: '#,##0.00', 40: '#,##0.00', 45: 'mm:ss', 46: '[h]:mm:ss', 47: 'mm:ss' };
/** A number the way its format code shows it. Covers dates, times, percentages, thousands, decimals and currency. */
export function formatNumber(value: number, code = 'General', date1904 = false) {
  const first = code.split(';')[0], symbols = first.replace(/"[^"]*"|\[[^\]]*\]|\\./g, '');
  if (!Number.isFinite(value)) return '';
  // [h]:mm is a length of time, so 25 hours stay 25 hours.
  const length = /\[(h|m|s)+\]/i.exec(first)?.[1].toLowerCase();
  if (length) {
    const total = Math.round(Math.abs(value) * 86400), two = (n: number) => String(n).padStart(2, '0');
    const parts = length === 'h' ? [Math.floor(total / 3600), two(Math.floor(total / 60) % 60), two(total % 60)] : length === 'm' ? [Math.floor(total / 60), two(total % 60)] : [total];
    return (value < 0 ? '-' : '') + parts.slice(0, first.split(':').length).join(':');
  }
  if (/[ymdhs]/i.test(symbols) && !/general/i.test(symbols)) {
    const date = new Date(Math.round((value - 25569 + (date1904 ? 1462 : 0)) * 86400) * 1000), day = /[yd]|mmm/i.test(symbols), clock = /[hs]/i.test(symbols);
    return Number.isNaN(date.getTime()) ? String(value) : new Intl.DateTimeFormat(undefined, { timeZone: 'UTC', ...(day ? { dateStyle: 'medium' } : {}), ...(clock ? { timeStyle: /s/i.test(symbols) ? 'medium' : 'short' } : {}) } as Intl.DateTimeFormatOptions).format(date);
  }
  const decimals = /\.([0#?]+)/.exec(symbols)?.[1].length ?? 0;
  if (symbols.includes('%')) return (value * 100).toFixed(decimals) + '%';
  // A fraction such as 1/2 shows as 0.5.
  if (/general|@|[?#\d]\/[?#\d]/i.test(symbols) || !/[0#]/.test(symbols)) return String(Number(value.toPrecision(15)));
  if (/E\+/i.test(symbols)) return value.toExponential(decimals);
  const currency = /\[\$([^\]-]+)/.exec(first)?.[1] ?? /[$€£¥₹৳]/.exec(first)?.[0] ?? '';
  const digits = Math.abs(value).toLocaleString(undefined, { minimumFractionDigits: decimals, maximumFractionDigits: decimals, useGrouping: symbols.includes(',') });
  return (value < 0 ? '-' : '') + currency + digits;
}
const column = (reference: string) => [.../^[A-Z]+/.exec(reference)?.[0] ?? 'A'].reduce((n, letter) => n * 26 + letter.charCodeAt(0) - 64, 0) - 1;
export async function readWorkbook(pack: Package) {
  const book = await pack.xml('xl/workbook.xml'); if (!book) throw new Error('This file has no sheets to show.');
  const links = await pack.links('xl/workbook.xml'), shared = await pack.xml('xl/sharedStrings.xml'), styles = await pack.xml('xl/styles.xml');
  // Reading hints for Japanese text (rPh) are not part of the value.
  const plain = (node: Element) => all(node, 't').filter(t => t.parentElement?.localName !== 'rPh').map(t => t.textContent).join('');
  const strings = shared ? all(shared, 'si').map(plain) : [];
  const codes = new Map(styles ? all(styles, 'numFmt').map(f => [Number(f.getAttribute('numFmtId')), f.getAttribute('formatCode') || '']) : []);
  const fonts = kids(styles && one(styles, 'fonts')).map(f => !!kid(f, 'b') && kid(f, 'b')!.getAttribute('val') !== '0');
  const looks = kids(styles && one(styles, 'cellXfs')).map(x => { const id = Number(x.getAttribute('numFmtId')); return { code: codes.get(id) ?? BUILT_IN[id], bold: fonts[Number(x.getAttribute('fontId'))] }; });
  const date1904 = /^(1|true)$/.test(one(book, 'workbookPr')?.getAttribute('date1904') || '');
  return all(book, 'sheet').filter(s => !/hidden/i.test(s.getAttribute('state') || '')).map(entry => ({ name: entry.getAttribute('name') || 'Sheet', read: async (): Promise<Sheet> => {
    const doc = await pack.xml(links.get(relation(entry))?.path || ''), rows: Sheet['rows'] = []; let columns = 0, cut = false;
    const spans = new Map(doc ? all(doc, 'mergeCell').map(m => { const [from, to = ''] = (m.getAttribute('ref') || '').split(':'); return [from, column(to) - column(from) + 1]; }) : []);
    for (const row of doc ? all(doc, 'row') : []) {
      if (rows.length >= MAX_ROWS) { cut = true; break; }
      const cells: Cell[] = [], number = Number(row.getAttribute('r')) || (rows.at(-1)?.number ?? 0) + 1;
      for (const c of kids(row, 'c')) {
        const ref = c.getAttribute('r') || '', at = ref ? column(ref) : cells.length, type = c.getAttribute('t') || 'n', raw = kid(c, 'v')?.textContent ?? '', look = looks[Number(c.getAttribute('s') || 0)];
        if (at >= MAX_COLUMNS) { cut = true; break; }
        const numeric = type === 'n' && raw !== '';
        const text = type === 's' ? strings[Number(raw)] ?? '' : type === 'inlineStr' ? plain(c) : type === 'b' ? (raw === '1' ? 'TRUE' : 'FALSE') : numeric ? formatNumber(Number(raw), look?.code, date1904) : raw;
        while (cells.length < at) cells.push({ text: '' });
        cells[at] = { text, ...(numeric ? { number: true } : {}), ...(look?.bold ? { bold: true } : {}), ...(spans.get(ref)! > 1 ? { span: Math.min(spans.get(ref)!, MAX_COLUMNS - at) } : {}) };
      }
      columns = Math.max(columns, ...cells.map((cell, i) => i + (cell.span ?? 1)));
      // A merged cell covers the ones after it.
      for (let i = 0; i < cells.length; i++) if (cells[i].span) cells.splice(i + 1, cells[i].span! - 1);
      rows.push({ number, cells });
    }
    return { name: entry.getAttribute('name') || 'Sheet', rows, columns, cut };
  } }));
}

// ── PowerPoint ───────────────────────────────────────────────────────────────
/** Positions are shares of the slide (0 to 1), and text sizes shares of its width, so a slide scales to any screen. */
export interface Run { text: string; size: number; bold?: boolean; italic?: boolean; underline?: boolean; color?: string }
export interface Paragraph { runs: Run[]; align: string; indent: number; bullet?: string }
export interface Box { x: number; y: number; w: number; h: number; turn: number; fill?: string; line?: string; round?: string; anchor: string; text: Paragraph[]; image?: string; table?: { widths: number[]; rows: Paragraph[][][] } }
export interface Slide { background: string; boxes: Box[] }
const IMAGES: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp', webp: 'image/webp', svg: 'image/svg+xml' };
const MAX_SLIDES = 200;
export async function readSlides(pack: Package) {
  const show = await pack.xml('ppt/presentation.xml'); if (!show) throw new Error('This file has no slides to show.');
  const size = one(show, 'sldSz'), W = Number(size?.getAttribute('cx')) || 12192000, H = Number(size?.getAttribute('cy')) || 6858000, links = await pack.links('ppt/presentation.xml');
  const paths = all(show, 'sldId').map(s => links.get(relation(s))?.path).filter((p): p is string => !!p);
  return { ratio: W / H, count: paths.length, slides: paths.slice(0, MAX_SLIDES).map(path => () => readSlide(pack, path, W, H)) };
}
type Links = Awaited<ReturnType<Package['links']>>;
const linked = (links: Links, type: string) => [...links.values()].find(l => l.type === type)?.path ?? '';
async function readSlide(pack: Package, path: string, W: number, H: number): Promise<Slide> {
  const own = await pack.links(path), layoutPath = linked(own, 'slideLayout'), layoutLinks = layoutPath ? await pack.links(layoutPath) : new Map() as Links;
  const masterPath = linked(layoutLinks, 'slideMaster'), masterLinks = masterPath ? await pack.links(masterPath) : new Map() as Links;
  const [slide, layout, master, theme] = await Promise.all([path, layoutPath, masterPath, linked(masterLinks, 'theme')].map(p => p ? pack.xml(p) : null));
  const scheme = theme && one(theme, 'clrScheme'), map = master && one(master, 'clrMap');
  const hex = (value: string | null | undefined) => value && /^[0-9a-f]{6}$/i.test(value) ? '#' + value : undefined;
  /** The colour inside a fill, from the file or its theme, with the theme's lighter and darker steps. */
  function color(holder: Element | null | undefined): string | undefined {
    const node = kids(holder).find(c => /Clr$/.test(c.localName)); if (!node) return;
    let base = hex(node.localName === 'sysClr' ? node.getAttribute('lastClr') : node.getAttribute('val'));
    if (node.localName === 'schemeClr') { const name = node.getAttribute('val') || '', entry = kids(kid(scheme, map?.getAttribute(name) || name))[0]; base = hex(entry?.getAttribute('lastClr') || entry?.getAttribute('val')); }
    if (!base) return node.localName === 'prstClr' ? ({ white: '#ffffff', black: '#000000' } as Record<string, string>)[node.getAttribute('val') || ''] : undefined;
    const part = (name: string) => { const value = kid(node, name)?.getAttribute('val'); return value ? Number(value) / 100000 : undefined; };
    const mod = part('lumMod') ?? part('shade') ?? 1, off = part('lumOff') ?? 0, tint = part('tint') ?? 1;
    const rgb = [1, 3, 5].map(i => { const v = parseInt(base!.slice(i, i + 2), 16) / 255; return Math.round(Math.min(1, Math.max(0, (1 - (1 - v) * tint) * mod + off)) * 255); });
    return `rgb(${rgb.join(' ')} / ${part('alpha') ?? 1})`;
  }
  const fill = (props: Element | null | undefined) => color(kid(props, 'solidFill')) ?? color(kid(props, 'gradFill', 'gsLst', 'gs'));
  const placeholder = (shape: Element) => one(shape, 'ph');
  /** The same placeholder on the layout and the master, where its position and text style usually live. */
  function parents(shape: Element) {
    const ph = placeholder(shape); if (!ph) return [];
    const type = ph.getAttribute('type') || 'body', index = ph.getAttribute('idx'), kind = type === 'ctrTitle' ? 'title' : type === 'subTitle' ? 'body' : type;
    const match = (doc: Document | null | undefined, byIndex: boolean) => doc ? all(doc, 'sp').find(s => { const p = placeholder(s), t = p?.getAttribute('type') || 'body'; return !!p && (byIndex && index ? p.getAttribute('idx') === index : t === type || (t === 'ctrTitle' ? 'title' : t === 'subTitle' ? 'body' : t) === kind); }) : undefined;
    return [match(layout, true) ?? match(layout, false), match(master, false)].filter((s): s is Element => !!s);
  }
  function text(shape: Element, body: Element | null, from: Element[]): Paragraph[] {
    const type = placeholder(shape)?.getAttribute('type') || (placeholder(shape) ? 'body' : ''), styles = master && one(master, 'txStyles');
    const list = kid(styles, /^(title|ctrTitle)$/.test(type) ? 'titleStyle' : type && !['dt', 'ftr', 'sldNum'].includes(type) ? 'bodyStyle' : 'otherStyle');
    const scale = Number(one(body, 'normAutofit')?.getAttribute('fontScale') || 100000) / 100000;
    return kids(body, 'p').map(p => {
      const props = kid(p, 'pPr'), level = `lvl${Number(props?.getAttribute('lvl') || 0) + 1}pPr`;
      const chain = [kid(body, 'lstStyle', level), ...from.map(s => kid(s, 'txBody', 'lstStyle', level)), kid(list, level)].filter((e): e is Element => !!e);
      const find = <T>(read: (e: Element) => T | null | undefined) => { for (const e of [props, ...chain]) { const value = e && read(e); if (value != null) return value; } };
      const mark = find(e => kid(e, 'buNone') ? '' : kid(e, 'buChar')?.getAttribute('char') ?? (kid(e, 'buAutoNum') ? '•' : null));
      const runs = kids(p).filter(r => ['r', 'br', 'fld'].includes(r.localName)).map((r): Run => {
        if (r.localName === 'br') return { text: '\n', size: 0.02 };
        const look = [kid(r, 'rPr'), ...chain.map(e => kid(e, 'defRPr'))].filter((e): e is Element => !!e), attribute = (name: string) => look.find(e => e.hasAttribute(name))?.getAttribute(name);
        const on = (name: string) => /^(1|true)$/.test(attribute(name) || '');
        let shade: string | undefined; for (const e of look) if ((shade = fill(e))) break;
        return { text: kid(r, 't')?.textContent ?? '', size: Number(attribute('sz') || 1800) / 100 * 12700 * scale / W, bold: on('b'), italic: on('i'), underline: !!attribute('u') && attribute('u') !== 'none', color: shade };
      });
      const align = ({ ctr: 'center', r: 'right', just: 'justify' } as Record<string, string>)[find(e => e.getAttribute('algn')) || ''] || 'left';
      return { runs, align, indent: Math.max(0, Number(find(e => e.getAttribute('marL')) || 0)) / W, ...(mark && runs.length ? { bullet: /^[\w§]$|[\uf000-\uf0ff]/.test(mark) ? '•' : mark } : {}) };
    });
  }
  const images = new Map<string, Promise<string>>();
  async function image(links: Links, blip: Element | null) {
    const file = links.get(relation(blip, 'embed'))?.path, type = file && IMAGES[file.split('.').at(-1)!.toLowerCase()], entry = type && pack.zip.file(file);
    if (!entry) return;
    if (!images.has(file)) images.set(file, entry.async('base64').then(data => `data:${type};base64,${data}`));
    return images.get(file);
  }
  const boxes: Box[] = [];
  interface Frame { x: number; y: number; w: number; h: number }
  async function draw(tree: Element | null, links: Links, inherited: boolean, place: (f: Frame) => Frame) {
    for (const shape of kids(tree)) {
      if (shape.localName === 'AlternateContent') { await draw(kid(shape, 'Choice'), links, inherited, place); continue; }
      const ph = placeholder(shape), from = parents(shape);
      // A layout's placeholders are only hints for the author.
      if (inherited && ph) continue;
      const props = kid(shape, shape.localName === 'grpSp' ? 'grpSpPr' : 'spPr');
      const frame = (e: Element | null): (Frame & { turn: number }) | null => { const off = kid(e, 'off'), ext = kid(e, 'ext'); return off && ext ? { x: Number(off.getAttribute('x')), y: Number(off.getAttribute('y')), w: Number(ext.getAttribute('cx')), h: Number(ext.getAttribute('cy')), turn: Number(e!.getAttribute('rot') || 0) / 60000 } : null; };
      const at = frame(kid(props, 'xfrm') ?? kid(shape, 'xfrm')) ?? from.map(s => frame(kid(s, 'spPr', 'xfrm'))).find(Boolean);
      if (shape.localName === 'grpSp') {
        const inner = kid(props, 'xfrm'), start = kid(inner, 'chOff'), extent = kid(inner, 'chExt');
        if (!at || !start || !extent) { await draw(shape, links, inherited, place); continue; }
        const ox = Number(start.getAttribute('x')), oy = Number(start.getAttribute('y')), sx = at.w / (Number(extent.getAttribute('cx')) || 1), sy = at.h / (Number(extent.getAttribute('cy')) || 1);
        await draw(shape, links, inherited, f => place({ x: at.x + (f.x - ox) * sx, y: at.y + (f.y - oy) * sy, w: f.w * sx, h: f.h * sy })); continue;
      }
      if (!at || !['sp', 'pic', 'graphicFrame', 'cxnSp'].includes(shape.localName)) continue;
      const placed = place(at), body = kid(shape, 'txBody'), look = kid(shape, 'style'), geometry = kid(props, 'prstGeom')?.getAttribute('prst');
      const anchor = [shape, ...from].map(s => kid(s, 'txBody', 'bodyPr')?.getAttribute('anchor')).find(Boolean);
      const box: Box = { x: placed.x / W, y: placed.y / H, w: placed.w / W, h: placed.h / H, turn: at.turn, anchor: anchor === 'ctr' ? 'center' : anchor === 'b' ? 'end' : 'start', text: body ? text(shape, body, from) : [],
        fill: kid(props, 'noFill') ? undefined : fill(props) ?? [...from].map(s => fill(kid(s, 'spPr'))).find(Boolean) ?? (shape.localName === 'sp' ? color(kid(look, 'fillRef')) : undefined),
        line: kid(props, 'ln', 'noFill') ? undefined : fill(kid(props, 'ln')) ?? (Number(kid(look, 'lnRef')?.getAttribute('idx') || 0) ? color(kid(look, 'lnRef')) : undefined),
        round: geometry === 'ellipse' ? '50%' : geometry === 'roundRect' ? '1cqw' : undefined };
      // Text on a shape takes the shape's own text colour when nothing else sets one.
      const shade = color(kid(look, 'fontRef')); if (shade) for (const p of box.text) for (const run of p.runs) run.color ??= shade;
      box.image = await image(links, kid(shape, 'blipFill', 'blip') ?? kid(props, 'blipFill', 'blip'));
      const table = one(shape, 'tbl');
      if (table) { const widths = all(kid(table, 'tblGrid')!, 'gridCol').map(c => Number(c.getAttribute('w'))), total = widths.reduce((a, b) => a + b, 0) || 1; box.table = { widths: widths.map(w => w / total), rows: kids(table, 'tr').map(row => kids(row, 'tc').map(cell => text(shape, kid(cell, 'txBody'), []))) }; }
      else if (shape.localName === 'graphicFrame') box.text = [{ runs: [{ text: 'A chart or diagram is here. Download the file to see it.', size: 0.014, italic: true }], align: 'center', indent: 0 }];
      if (box.image || box.table || box.fill || box.line || box.text.some(p => p.runs.length)) boxes.push(box);
    }
  }
  const same = (f: Frame) => f, tree = (doc: Document | null | undefined) => doc ? one(doc, 'spTree') : null, hides = (doc: Document | null | undefined) => doc?.documentElement.getAttribute('showMasterSp') === '0';
  if (!hides(slide)) { if (!hides(layout)) await draw(tree(master), masterLinks, true, same); await draw(tree(layout), layoutLinks, true, same); }
  await draw(tree(slide), own, false, same);
  let background: string | undefined;
  for (const doc of [slide, layout, master]) { const bg = doc && one(doc, 'bg'); if (bg && (background = fill(kid(bg, 'bgPr')) ?? color(kid(bg, 'bgRef')))) break; }
  const picture = await (async () => { for (const [doc, l] of [[slide, own], [layout, layoutLinks], [master, masterLinks]] as const) { const blip = one(doc && one(doc, 'bg'), 'blip'); if (blip) return image(l, blip); } })();
  if (picture) boxes.unshift({ x: 0, y: 0, w: 1, h: 1, turn: 0, anchor: 'start', text: [], image: picture });
  return { background: background ?? '#ffffff', boxes };
}

// ── Word ─────────────────────────────────────────────────────────────────────
/** Draws into a frame where scripts are off, because a document can carry links and styles of its own. Returns the width of its widest page. */
export async function drawWord(data: ArrayBuffer, frame: Document) {
  const { renderAsync } = await import('docx-preview');
  const styles = frame.createElement('div'), body = frame.createElement('div'); frame.body.style.cssText = 'margin:0;zoom:1;background:gray'; frame.body.replaceChildren(styles, body);
  try { await renderAsync(data, body, styles, { inWrapper: true, useBase64URL: true, ignoreFonts: true, renderAltChunks: false, experimental: false }); } catch { throw new Error('This file is damaged or protected with a password, so it can’t be shown here.'); }
  // Links open beside the index, and only if they lead to a website. One inside the document would load the index in this frame.
  for (const link of frame.querySelectorAll('a')) { const href = link.getAttribute('href') || ''; if (/^(https?|mailto):/i.test(href)) { link.target = '_blank'; link.rel = 'noopener noreferrer'; } else link.removeAttribute('href'); }
  const wrapper = frame.querySelector<HTMLElement>('.docx-wrapper'); if (wrapper) wrapper.style.padding = '12px 12px 0';
  return Math.max(0, ...[...frame.querySelectorAll<HTMLElement>('section.docx')].map(page => page.offsetWidth)) + 24;
}
