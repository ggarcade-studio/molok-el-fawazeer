// The parts of claude.ai's page runtime this edition uses: shared documents
// (`db`) that every viewer of the page reads and writes, and live rooms
// (`room`) for quick messages and for knowing who has the page open.
// Both may be missing (a copy of the page opened elsewhere, or not granted),
// and the game then still works on one phone.

export interface DocSnap {
  id: string;
  exists: boolean;
  data(): Record<string, unknown> | undefined;
  metadata: { fromCache: boolean; hasPendingWrites: boolean };
}

export interface QuerySnap {
  docs: DocSnap[];
  size: number;
  empty: boolean;
  metadata: { fromCache: boolean; hasPendingWrites: boolean };
}

type DbError = { code: string; message: string };

export interface DocRef {
  id: string;
  path: string;
  get(): Promise<DocSnap>;
  set(data: Record<string, unknown>): Promise<void>;
  update(data: Record<string, unknown>): Promise<void>;
  delete(): Promise<void>;
  onSnapshot(next: (snap: DocSnap) => void, error?: (e: DbError) => void): () => void;
}

export interface CollRef {
  path: string;
  doc(id: string): DocRef;
  get(): Promise<QuerySnap>;
  onSnapshot(next: (snap: QuerySnap) => void, error?: (e: DbError) => void): () => void;
}

export interface Db {
  doc(path: string): DocRef;
  collection(path: string): CollRef;
}

export interface Peer {
  peer: string;
  isMe: boolean;
  sameTab: boolean;
  presence: Readonly<Record<string, unknown>>;
}

export interface RoomMessage {
  topic: string;
  data?: unknown;
  peer: string;
  isMe?: boolean;
  sameTab?: boolean;
}

export interface NamedRoom {
  emit(topic: string, data?: unknown): Promise<void>;
  on(topic: string, handler: (msg: RoomMessage) => void, onError?: (e: DbError) => void): () => void;
  presence(patch: Record<string, unknown>): Promise<void>;
  onPeers(handler: (change: { peers: readonly Peer[] }) => void, onError?: (e: DbError) => void): () => void;
  leave(): Promise<void>;
}

export interface Rooms {
  join(name: string): Promise<NamedRoom>;
}

declare global {
  interface Window {
    claude?: { use(name: string): Promise<unknown> };
  }
}

export const runtime: { db: Db | null; room: Rooms | null } = { db: null, room: null };

/** Asks the page runtime for shared documents and live rooms. Resolves within about 10 s either way. */
export async function connect() {
  const claude = typeof window === "undefined" ? undefined : window.claude;
  if (!claude?.use) return;
  const [db, room] = await Promise.all([claude.use("db").catch(() => null), claude.use("room").catch(() => null)]);
  runtime.db = (db as Db | null) ?? null;
  runtime.room = (room as Rooms | null) ?? null;
}

/** This open page: one id per browser tab, kept across a reload of that tab. */
export const CLIENT: string = (() => {
  const fresh = () => Math.random().toString(36).slice(2, 10) + Math.random().toString(36).slice(2, 6);
  try {
    const kept = sessionStorage.getItem("molok-client");
    if (kept && /^[a-z0-9]{6,16}$/.test(kept)) return kept;
    const id = fresh();
    sessionStorage.setItem("molok-client", id);
    return id;
  } catch {
    return fresh();
  }
})();

/**
 * Writes one document one write at a time, as the runtime asks: while a
 * write is out, later changes wait and only the newest is written next.
 */
export function writer(ref: () => DocRef | null, minGapMs = 0) {
  let next: Record<string, unknown> | null = null;
  let busy = false;
  const run = async () => {
    if (busy) return;
    busy = true;
    while (next) {
      const body = next;
      next = null;
      const target = ref();
      if (!target) break;
      try {
        await target.set(body);
      } catch (err) {
        console.warn("could not save", target.path, err);
      }
      if (minGapMs) await new Promise((r) => setTimeout(r, minGapMs));
    }
    busy = false;
  };
  return (body: Record<string, unknown>) => {
    next = body;
    void run();
  };
}
