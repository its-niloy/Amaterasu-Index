export const CACHE_TTL = 30_000;
/** Folder paths and item details change rarely, and every change made here clears the cache, so they are kept longer. */
export const STABLE_TTL = 300_000;
// A page of a thousand files takes far more memory than one file's details, so both the entries and the files in them are limited.
const MAX_ENTRIES = 500, MAX_FILES = 20_000;
interface Entry { value: unknown; expires: number; files: number }
const filesIn = (value: unknown) => { const files = (value as { files?: unknown } | null)?.files ?? value; return Array.isArray(files) ? files.length : 1; };
export class CacheStore {
  constructor(private shared = { entries: new Map<string, Entry>(), files: 0, generation: 0 }, private prefix = '') {}
  /** The same store under its own keys, so clearing any part clears every part. */
  scope(prefix: string) { return new CacheStore(this.shared, prefix); }
  get revision() { return this.shared.generation; }
  private drop(key: string) { const { shared } = this, entry = shared.entries.get(key); if (entry) { shared.entries.delete(key); shared.files -= entry.files; } }
  get<T>(key: string): T | undefined {
    const entry = this.shared.entries.get(this.prefix + key);
    if (!entry || entry.expires <= Date.now()) { this.drop(this.prefix + key); return undefined; }
    return structuredClone(entry.value) as T;
  }
  async remember<T>(key: string, read: () => Promise<T>, ttl = CACHE_TTL): Promise<T> {
    const cached = this.get<T>(key);
    if (cached !== undefined) return cached;
    const { shared } = this, generation = shared.generation;
    const value = await read();
    if (generation === shared.generation) {
      const files = filesIn(value); this.drop(this.prefix + key);
      while (shared.entries.size && (shared.entries.size >= MAX_ENTRIES || shared.files + files > MAX_FILES)) this.drop(shared.entries.keys().next().value!);
      shared.entries.set(this.prefix + key, { value: structuredClone(value), expires: Date.now() + ttl, files }); shared.files += files;
    }
    return value;
  }
  // A moved folder changes descendant paths and ancestor totals as well as its own listing.
  invalidatePath(_path: string) { this.shared.generation++; this.shared.entries.clear(); this.shared.files = 0; }
  invalidateFolder(id: string) { this.invalidatePath(id); }
  /** After something new was added: lists and sizes changed, but every known folder is still where it was. */
  added() {
    this.shared.generation++;
    for (const key of this.shared.entries.keys()) if (!/(^|\0)(path|file):/.test(key)) this.drop(key);
  }
}
const stores = new Map<string, CacheStore>();
export function cacheFor(key: string) {
  let cache = stores.get(key);
  if (!cache) { if (stores.size >= 8) stores.clear(); cache = new CacheStore(); stores.set(key, cache); }
  return cache;
}
