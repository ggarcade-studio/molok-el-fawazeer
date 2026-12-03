// The photos of one game played on one phone (one part of its deal). A game on
// one phone has no room to keep its photos, so the Worker gives each deal a
// Durable Object of its own (env.DEAL.idFromName(id)), which does what a room
// does for its rounds: fetches the photos from Wikimedia two at a time, keeps
// them under random keys (/api/img/d-<id>/<key>), and deletes everything six
// hours later, as the Node server forgets its photo keys.

import { DurableObject } from "cloudflare:workers";
import { newId } from "../../src/lib/server/room-engine";
import { fetchPhoto, PHOTO_CONCURRENCY, type Photo } from "./photos";

const DEAL_KEY = "deal";
const photoKey = (url: string) => `photo:${url}`;
/** How long a deal's photos are kept. */
const DEAL_LIFE_MS = 6 * 60 * 60 * 1000;
/** The deal answers by then, even if the first photos are still on their way. */
const READY_WAIT_MS = 6000;

interface Stored {
  /** Photo key → photo address. */
  keys: Record<string, string>;
  /** Photo address → kept (true), or could not be fetched (false). */
  photos: Record<string, boolean>;
}

export class Deal extends DurableObject<Env> {
  private stored: Stored = { keys: {}, photos: {} };
  private loading = new Map<string, Promise<boolean>>();
  private active = 0;
  private waiting: (() => void)[] = [];

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      this.stored = (await ctx.storage.get<Stored>(DEAL_KEY)) ?? { keys: {}, photos: {} };
    });
  }

  /**
   * Keys for a deal's photos, in order. All of them are fetched, the first
   * `readyFirst` before this answers; `failed` lists those that could not be had
   * by then, whose questions the Worker leaves out.
   */
  async hold(urls: string[], readyFirst: number): Promise<{ keys: string[]; failed: string[] }> {
    const keys = urls.map((url) => {
      const key = newId();
      this.stored.keys[key] = url;
      return key;
    });
    await this.ctx.storage.put(DEAL_KEY, this.stored);
    await this.ctx.storage.setAlarm(Date.now() + DEAL_LIFE_MS);
    const jobs = urls.map((url) => this.load(url));
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([Promise.all(jobs.slice(0, readyFirst)), new Promise((done) => (timer = setTimeout(done, READY_WAIT_MS)))]);
    clearTimeout(timer);
    return { keys, failed: urls.filter((url) => this.stored.photos[url] === false) };
  }

  /** A photo by its key, fetched now if it has not come yet. */
  async photo(key: string): Promise<Photo | null> {
    const url = this.stored.keys[key];
    if (!url || !(await this.load(url))) return null;
    return (await this.ctx.storage.get<Photo>(photoKey(url))) ?? null;
  }

  async alarm() {
    await this.ctx.storage.deleteAll();
    this.stored = { keys: {}, photos: {} };
  }

  /** Fetches a photo once, two at a time at most; true once it is kept. */
  private load(url: string): Promise<boolean> {
    if (url in this.stored.photos) return Promise.resolve(this.stored.photos[url]);
    let job = this.loading.get(url);
    if (!job) {
      job = (async () => {
        if (this.active >= PHOTO_CONCURRENCY) await new Promise<void>((go) => this.waiting.push(go));
        this.active++;
        try {
          const photo = await fetchPhoto(url, this.env as Env & { MOLOK_CONTACT?: string; MOLOK_FAKE_IMAGES?: string });
          if (photo) await this.ctx.storage.put(photoKey(url), photo);
          this.stored.photos[url] = Boolean(photo);
          await this.ctx.storage.put(DEAL_KEY, this.stored);
          return Boolean(photo);
        } finally {
          this.active--;
          this.loading.delete(url);
          this.waiting.shift()?.();
        }
      })();
      this.loading.set(url, job);
    }
    return job;
  }
}
