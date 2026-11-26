import { photoKey } from "../photo-key.mjs";

// The Claude edition's photos: the same calls as src/lib/server/images.ts.
// A page on claude.ai cannot load pictures from Wikimedia, so the build packs
// every photo into files published beside the page; a question's photo is
// named by photoKey and unpacked on each phone (claude/photo.ts).

/** The photos the build packed, set by claude/build.mjs. */
declare const __PHOTO_KEYS__: string[];
const packed = new Set<string>(typeof __PHOTO_KEYS__ === "undefined" ? [] : __PHOTO_KEYS__);

/** True when the photo was packed with the page. A question whose photo is missing is not asked. */
export const isWarm = (url: string) => packed.has(photoKey(url));

export function warm(url: string): Promise<boolean> {
  return Promise.resolve(isWarm(url));
}

/** The photo's name in the packed files; the address says nothing about who is in it. */
export const imageKey = (url: string) => photoKey(url);

export async function imageFor(key: string): Promise<null> {
  void key;
  return null;
}
