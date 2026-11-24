import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

// Photos for picture questions.
//
// A Wikimedia address spells out who is in the photo ("…/Adel_Emam.jpg"), so
// browsers never see it. The server fetches the photo once, keeps it in
// data/photos, and hands each question a random key; the browser asks for
// /api/img/<key> and learns nothing from the address.

interface Stored {
  type: string;
  body: Buffer;
}

const KEY_LIFE_MS = 6 * 60 * 60 * 1000;
const store = globalThis as unknown as { __molokImgKeys?: Map<string, { url: string; at: number }>; __molokImgReady?: Map<string, Stored | null>; __molokImgBusy?: Map<string, Promise<Stored | null>> };
const keys: Map<string, { url: string; at: number }> = (store.__molokImgKeys ??= new Map());
const ready: Map<string, Stored | null> = (store.__molokImgReady ??= new Map()); // url → photo, or null when it could not be fetched
const busy: Map<string, Promise<Stored | null>> = (store.__molokImgBusy ??= new Map());

const photoDir = () => path.join(process.env.MOLOK_DATA_DIR ?? path.join(process.cwd(), "data"), "photos");
const fileFor = (url: string) => path.join(photoDir(), createHash("sha1").update(url).digest("hex").slice(0, 24));

/** Tests and offline play: a drawn placeholder instead of a fetched photo. */
function placeholder(url: string): Stored {
  const hue = parseInt(createHash("sha1").update(url).digest("hex").slice(0, 4), 16) % 360;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 500 400"><rect width="500" height="400" fill="hsl(${hue} 60% 45%)"/><circle cx="250" cy="170" r="80" fill="hsl(${hue} 70% 75%)"/><rect x="130" y="270" width="240" height="130" rx="60" fill="hsl(${hue} 70% 75%)"/></svg>`;
  return { type: "image/svg+xml", body: Buffer.from(svg) };
}

let active = 0;
const queue: (() => void)[] = [];
async function politely<T>(fetchIt: () => Promise<T>): Promise<T> {
  if (active >= 6) await new Promise<void>((go) => queue.push(go));
  active++;
  try {
    return await fetchIt();
  } finally {
    active--;
    queue.shift()?.();
  }
}

async function load(url: string): Promise<Stored | null> {
  if (process.env.MOLOK_FAKE_IMAGES) return placeholder(url);
  const file = fileFor(url);
  try {
    return { type: readFileSync(`${file}.type`, "utf8"), body: readFileSync(file) };
  } catch {
    // not kept yet
  }
  try {
    const res = await politely(() => fetch(url, { headers: { "User-Agent": "MolokTriviaGame/1.0 (party game photo cache)" }, signal: AbortSignal.timeout(10_000) }));
    const type = res.headers.get("content-type") ?? "";
    if (!res.ok || !type.startsWith("image/")) return null;
    const body = Buffer.from(await res.arrayBuffer());
    if (body.length < 200 || body.length > 6_000_000) return null;
    try {
      mkdirSync(photoDir(), { recursive: true });
      writeFileSync(file, body);
      writeFileSync(`${file}.type`, type);
    } catch {
      // it still works from memory for this run
    }
    return { type, body };
  } catch {
    return null;
  }
}

/** Fetches a photo ahead of time. Resolves true once it can be served. */
export function warm(url: string): Promise<boolean> {
  if (ready.has(url)) return Promise.resolve(ready.get(url) !== null);
  let job = busy.get(url);
  if (!job) {
    job = load(url).then((photo) => {
      // Keep at most a few hundred photos in memory; the disk has the rest.
      if (ready.size > 400) for (const old of [...ready.keys()].slice(0, 100)) ready.delete(old);
      ready.set(url, photo);
      busy.delete(url);
      return photo;
    });
    busy.set(url, job);
  }
  return job.then((photo) => photo !== null);
}

/** True when the photo has been fetched and can be shown at once. */
export const isWarm = (url: string) => Boolean(ready.get(url));

/** A fresh, meaningless address for a photo. */
export function imageKey(url: string): string {
  const now = Date.now();
  if (keys.size > 5000) for (const [key, entry] of keys) if (now - entry.at > KEY_LIFE_MS) keys.delete(key);
  const key = randomBytes(12).toString("base64url");
  keys.set(key, { url, at: now });
  return key;
}

export async function imageFor(key: string): Promise<Stored | null> {
  const entry = keys.get(key);
  if (!entry) return null;
  await warm(entry.url);
  return ready.get(entry.url) ?? null;
}
