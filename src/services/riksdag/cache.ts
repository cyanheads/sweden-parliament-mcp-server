/**
 * @fileoverview Process-local byte-bounded LRU for validated public responses.
 * @module services/riksdag/cache
 */
interface WireValue {
  /** One string derived from `serialized`, living and dying with this entry. */
  derived?: string;
  serialized: string;
}

interface Entry<T> {
  expiresAt: number;
  retrievedAt: string;
  sizeBytes: number;
  value: WireValue | { prepared: T };
}

const MAX_ENTRIES = 64;
const MAX_BYTES = 32 * 1024 * 1024;
const encoder = new TextEncoder();
const utf8Bytes = (value: string) => encoder.encode(value).byteLength;

/** Shares its entry and byte bounds across serialized successes and immutable prepared values. */
export class PublicResponseCache<T = never> {
  readonly #entries = new Map<string, Entry<T>>();
  #sizeBytes = 0;

  /** Returns a serialized validated success, with its memo when one exists, and refreshes its LRU position. */
  get(key: string): { serialized: string; retrievedAt: string; derived?: string } | undefined {
    const entry = this.#get(key);
    return entry && 'serialized' in entry.value
      ? { ...entry.value, retrievedAt: entry.retrievedAt }
      : undefined;
  }

  /** Returns a prepared snapshot without decoding wire data. */
  getPrepared(key: string): { data: T; retrievedAt: string } | undefined {
    const entry = this.#get(key);
    return entry && 'prepared' in entry.value
      ? { data: entry.value.prepared, retrievedAt: entry.retrievedAt }
      : undefined;
  }

  #get(key: string): Entry<T> | undefined {
    const entry = this.#entries.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt <= Date.now()) {
      this.#delete(key, entry);
      return undefined;
    }
    this.#entries.delete(key);
    this.#entries.set(key, entry);
    return entry;
  }

  /** Oversized entries are omitted; eviction never serves stale data. */
  set(key: string, serialized: string, retrievedAt: string, ttlMs: number): void {
    this.#set(key, { serialized }, utf8Bytes(serialized), retrievedAt, ttlMs);
  }

  /** Stores the complete immutable snapshot using the endpoint's retained size estimate. */
  setPrepared(key: string, data: T, sizeBytes: number, retrievedAt: string, ttlMs: number): void {
    const prior = this.#entries.get(key);
    if (prior && prior.expiresAt > Date.now() && prior.retrievedAt > retrievedAt) return;
    this.#set(key, { prepared: data }, sizeBytes, retrievedAt, ttlMs);
  }

  #set(
    key: string,
    value: Entry<T>['value'],
    sizeBytes: number,
    retrievedAt: string,
    ttlMs: number,
  ): void {
    const prior = this.#entries.get(key);
    if (prior) this.#delete(key, prior);
    if (sizeBytes > MAX_BYTES) return;
    this.#makeRoom(sizeBytes, 1);
    this.#entries.set(key, { value, retrievedAt, expiresAt: Date.now() + ttlMs, sizeBytes });
    this.#sizeBytes += sizeBytes;
  }

  /**
   * Attaches `derived` to the live entry under `key` only while it still holds exactly `serialized`
   * and has no memo yet. Its UTF-8 bytes join the entry's size and the total bound, evicting older
   * entries; an entry whose wire plus memo would exceed the bound keeps no memo.
   */
  memoize(key: string, serialized: string, derived: string): void {
    const entry = this.#entries.get(key);
    if (
      !entry ||
      !('serialized' in entry.value) ||
      entry.value.serialized !== serialized ||
      entry.value.derived !== undefined ||
      entry.expiresAt <= Date.now()
    )
      return;
    const sizeBytes = utf8Bytes(derived);
    if (entry.sizeBytes + sizeBytes > MAX_BYTES) return;
    this.#makeRoom(sizeBytes, 0, key);
    entry.value.derived = derived;
    entry.sizeBytes += sizeBytes;
    this.#sizeBytes += sizeBytes;
  }

  /** Drops expired entries, then the least recently used, until `sizeBytes` and `addedEntries` fit; `keep` stays. */
  #makeRoom(sizeBytes: number, addedEntries: 0 | 1, keep?: string): void {
    const now = Date.now();
    for (const [key, entry] of this.#entries)
      if (key !== keep && entry.expiresAt <= now) this.#delete(key, entry);
    for (const [key, entry] of this.#entries) {
      if (
        this.#entries.size + addedEntries <= MAX_ENTRIES &&
        this.#sizeBytes + sizeBytes <= MAX_BYTES
      )
        break;
      if (key !== keep) this.#delete(key, entry);
    }
  }

  #delete(key: string, entry: Entry<T>): void {
    this.#entries.delete(key);
    this.#sizeBytes -= entry.sizeBytes;
  }
}
