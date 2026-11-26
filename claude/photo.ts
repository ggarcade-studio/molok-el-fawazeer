import { useEffect, useState } from "react";
import { chunkOf } from "./photo-key.mjs";

// The Claude edition's usePhoto (see src/lib/photo.ts): a question's photo
// arrives as /api/img/<key>, and the photo itself is in one of the packed
// files published beside the page (photos/NN.json, key → data: URL). Each
// file is fetched once, the first time one of its photos is needed.

const files = new Map<number, Promise<Record<string, string>>>();
const ready = new Map<string, string | null>();

function load(n: number): Promise<Record<string, string>> {
  let file = files.get(n);
  if (!file) {
    file = fetch(`photos/${String(n).padStart(2, "0")}.json`)
      .then((res) => (res.ok ? res.json() : {}))
      .catch(() => {
        files.delete(n); // try again next time
        return {};
      });
    files.set(n, file);
  }
  return file;
}

export function usePhoto(src: string | null): string | null | undefined {
  const key = src?.startsWith("/api/img/") ? src.slice("/api/img/".length) : null;
  const [, setLoaded] = useState(0);
  useEffect(() => {
    if (!key || ready.has(key)) return;
    let live = true;
    void load(chunkOf(key)).then((photos) => {
      ready.set(key, photos[key] ?? null);
      if (live) setLoaded((n) => n + 1);
    });
    return () => {
      live = false;
    };
  }, [key]);
  if (!src) return null;
  if (!key) return src;
  return ready.has(key) ? ready.get(key) : undefined;
}
