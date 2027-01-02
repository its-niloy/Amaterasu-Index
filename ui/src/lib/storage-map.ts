import { FOLDER_MIME, SCAN_FOLDERS, type DriveFile, type ScanCursor, type ScanPage } from '../../../shared/types';

/** An item in a scan. `kids` is set on folders; `size`, `files` and `modified` cover everything inside. */
export interface MapNode { file: DriveFile; parent: MapNode | null; kids: MapNode[] | null; size: number; files: number; modified: string; type: string }
/** `rest`: the area of a folder's items too small to draw one by one, with the biggest of them. */
export interface MapBox { node: MapNode; x: number; y: number; w: number; h: number; head: number; depth: number; rest?: MapNode }
/** Height of a folder's name strip on the map. */
export const HEAD = 24;
const PARALLEL = 4, RETRIES = 5, GIVE_UP = 4;

const DOCS: Record<string, string> = { document: 'Google Docs', spreadsheet: 'Google Sheets', presentation: 'Google Slides', drawing: 'Google Drawings' };
/** What the file-type list groups by: `.ext`, the Google editor, or a plain label. */
export function typeOf(file: DriveFile) {
  const google = /^application\/vnd\.google-apps\.(.+)$/.exec(file.mimeType);
  if (google) return DOCS[google[1]] || 'Google file';
  const ext = /.\.([a-z0-9]{1,8})$/i.exec(file.name);
  return ext ? '.' + ext[1].toLowerCase() : 'No extension';
}
export function lineage(node: MapNode) { const chain: MapNode[] = []; for (let n: MapNode | null = node; n; n = n.parent) chain.unshift(n); return chain; }
/** Children, biggest first. Sorting in place keeps the next call on a nearly sorted list cheap. */
export const sorted = (node: MapNode) => node.kids!.sort((a, b) => b.size - a.size || (a.file.name < b.file.name ? -1 : 1));
export function eachFile(node: MapNode, visit: (file: MapNode) => void) {
  const stack = [node];
  for (let n = stack.pop(); n; n = stack.pop()) if (n.kids) for (const kid of n.kids) stack.push(kid); else visit(n);
}
/** The `limit` biggest files, without sorting the whole drive. */
export function largest(root: MapNode, type: string, limit = 100) {
  let top: MapNode[] = [], floor = -1;
  const trim = () => { top.sort((a, b) => b.size - a.size); top = top.slice(0, limit); if (top.length === limit) floor = top[limit - 1].size; };
  eachFile(root, n => { if (n.size > floor && (!type || n.type === type) && top.push(n) >= limit * 10) trim(); });
  trim(); return top;
}

/** Squarified treemap (Bruls, Huizing, van Wijk) of everything inside `zoom`. Parents come before their children. */
export function layout(zoom: MapNode, width: number, height: number) {
  const boxes: MapBox[] = [];
  const fill = (node: MapNode, x: number, y: number, w: number, h: number, depth: number) => {
    const items = sorted(node), total = node.size;
    if (!total || w <= 0 || h <= 0) return;
    const scale = w * h / total;
    for (let i = 0; i < items.length && items[i].size;) {
      const side = Math.min(w, h), max = items[i].size * scale;
      let strip = 0, worst = Infinity, end = i;
      for (; end < items.length && items[end].size; end++) {
        const area = items[end].size * scale, next = strip + area, ratio = Math.max(side * side * max / (next * next), next * next / (side * side * area));
        if (ratio > worst) break;
        worst = ratio; strip = next;
      }
      const thick = strip / side, wide = w >= h;
      // Items only get smaller from here, so the rest share one box instead of looking like empty space.
      if (thick < 1.5) { if (w >= 1.5 && h >= 1.5) boxes.push({ node, x, y, w, h, head: 0, depth, rest: items[i] }); return; }
      for (let at = 0; i < end; i++) {
        const length = items[i].size * scale / thick;
        place(items[i], wide ? x : x + at, wide ? y + at : y, wide ? thick : length, wide ? length : thick, depth);
        at += length;
      }
      if (wide) { x += thick; w -= thick; } else { y += thick; h -= thick; }
    }
  };
  const place = (node: MapNode, x: number, y: number, w: number, h: number, depth: number) => {
    if (w < 1.5 || h < 1.5) return;
    const head = node.kids && w >= 64 && h >= 48 ? HEAD : 0;
    boxes.push({ node, x, y, w, h, head, depth });
    if (node.kids) { const gap = Math.min(w, h) > 24 ? 4 : 1; fill(node, x + gap, y + (head || gap), w - 2 * gap, h - (head || gap) - gap, depth + 1); }
  };
  fill(zoom, 0, 0, width, height, 0);
  return boxes;
}

/** The last scan and how its page was left. It lives until sign-out, a reload or another scan. */
export const kept = { key: '', scan: null as Scan | null, view: null as null | { zoomed: MapNode | null; picked: MapNode | null; filter: string; tab: 'tree' | 'files'; open: Set<MapNode> } };
export function forgetScan() { kept.scan?.stop(); kept.scan = kept.view = null; kept.key = ''; }

/** Reads a folder tree step by step and keeps totals current as pages arrive. Can be stopped and continued. */
export class Scan {
  root: MapNode | null = null;
  path = '/';
  running = false;
  error = '';
  onchange = () => {};
  /** First retry delay in milliseconds; each retry doubles it. */
  backoff = 1000;
  private nodes = new Map<string, MapNode>();
  private queue: ScanCursor[] = [];
  private controller = new AbortController();
  constructor(private start: { path: string; folderId: string }, private read: (body: { path: string; folderId: string } | { cursors: string[] }, signal: AbortSignal) => Promise<ScanPage>) {}
  /** Known folders that were not read to the end. Their own subfolders are still unknown. */
  get unread() { return this.queue.reduce((sum, c) => sum + c.folders, 0); }
  stop() { this.controller.abort(); }
  async run() {
    if (this.running) return;
    this.running = true; this.error = ''; this.onchange();
    let refused = 0;
    const { signal } = this.controller = new AbortController(), failed: ScanCursor[] = [], active = new Set<Promise<void>>();
    const step = async (batch: ScanCursor[]) => {
      try { this.add(await this.fetch(batch.length ? { cursors: batch.map(c => c.token) } : this.start, signal)); this.onchange(); }
      catch (error) {
        failed.push(...batch);
        if (signal.aborted) return;
        this.error = error instanceof Error ? error.message : 'The scan could not continue.';
        // One bad folder should not end the scan; a run of failures means Drive or the connection is down.
        if (++refused >= GIVE_UP) this.controller.abort();
      }
    };
    if (!this.root) await step([]);
    while (active.size || (this.queue.length && !signal.aborted)) {
      while (this.queue.length && active.size < PARALLEL && !signal.aborted) { const job: Promise<void> = step(this.take()).finally(() => active.delete(job)); active.add(job); }
      await Promise.race(active);
    }
    this.queue.push(...failed); this.running = false; this.onchange();
  }
  /** Takes a node out of the tree and its totals, after it was moved to trash. */
  remove(node: MapNode) {
    const parent = node.parent; if (!parent) return;
    parent.kids!.splice(parent.kids!.indexOf(node), 1); node.parent = null;
    for (let n: MapNode | null = parent; n; n = n.parent) { n.size -= node.size; n.files -= node.files; n.modified = n.kids!.reduce((latest, kid) => kid.modified > latest ? kid.modified : latest, n.file.modifiedTime || ''); }
  }
  /** Undoes `remove`, after the item came back from the trash. */
  restore(node: MapNode, parent: MapNode) {
    if (node.parent) return;
    node.parent = parent; parent.kids!.push(node);
    for (let n: MapNode | null = parent; n; n = n.parent) { n.size += node.size; n.files += node.files; if (node.modified > n.modified) n.modified = node.modified; }
  }
  /** Small leftovers share one request, so deep narrow folders don't cost one each. */
  private take() {
    const first = this.queue.shift()!, batch = [first]; let folders = first.folders;
    if (!first.more) for (let i = 0; i < this.queue.length && folders < SCAN_FOLDERS;) {
      const next = this.queue[i];
      if (next.more || folders + next.folders > SCAN_FOLDERS) { i++; continue; }
      folders += next.folders; batch.push(next); this.queue.splice(i, 1);
    }
    return batch;
  }
  private async fetch(body: Parameters<Scan['read']>[0], signal: AbortSignal) {
    for (let attempt = 0; ; attempt++) {
      signal.throwIfAborted();
      try { return await this.read(body, signal); }
      catch (error) {
        const status = (error as { status?: number }).status;
        // No status means the connection dropped.
        if (signal.aborted || attempt >= RETRIES || (status && status !== 429 && status < 500)) throw error;
        await new Promise<void>(done => { const timer = setTimeout(done, this.backoff * 2 ** attempt * (1 + Math.random())); signal.addEventListener('abort', () => { clearTimeout(timer); done(); }, { once: true }); });
      }
    }
  }
  private add(page: ScanPage) {
    if (page.root) {
      const { id, name, path } = page.root;
      this.root = { file: { id, name, mimeType: FOLDER_MIME }, parent: null, kids: [], size: 0, files: 0, modified: '', type: '' };
      this.path = path; this.nodes.set(id, this.root);
    }
    for (const file of page.files) {
      // Older Drive items can sit in several folders; they are counted once, as in folder sizes.
      const parent = file.parents?.map(id => this.nodes.get(id)).find(n => n?.kids);
      if (!parent || this.nodes.has(file.id)) continue;
      const folder = file.mimeType === FOLDER_MIME, modified = file.modifiedTime || '';
      const node: MapNode = { file, parent, kids: folder ? [] : null, size: folder ? 0 : Number(file.size || 0), files: folder ? 0 : 1, modified, type: folder ? '' : typeOf(file) };
      this.nodes.set(file.id, node); parent.kids!.push(node);
      for (let n: MapNode | null = parent; n; n = n.parent) { n.size += node.size; n.files += node.files; if (modified > n.modified) n.modified = modified; }
    }
    this.queue.push(...page.next);
  }
}
