// Photos for picture questions, fetched by the room from Wikimedia ahead of
// the question (see room.ts), as src/lib/server/images.ts does on the Node server.
//
// Wikimedia's robot policy asks scripts to say who they are, with a way to
// reach whoever runs them, and to keep at most two requests to
// upload.wikimedia.org going at a time. The contact comes from the Worker
// secret MOLOK_CONTACT (`npx wrangler secret put MOLOK_CONTACT`); it is never
// kept in this repository. Without it the User-Agent is the Node server's.

export interface Photo {
  type: string;
  body: ArrayBuffer;
}

/** Wikimedia asks for at most two requests at a time; this keeps each room to that. */
export const PHOTO_CONCURRENCY = 2;
const MIN_BYTES = 200;
const MAX_BYTES = 6_000_000;

export function userAgent(contact: string | undefined): string {
  const who = contact?.trim();
  return who ? `MolokElFawazeer/1.0 (${who}) Cloudflare-Workers` : "MolokTriviaGame/1.0 (party game photo cache)";
}

/** Local checks and offline play: a drawn placeholder instead of a fetched photo. */
function placeholder(url: string): Photo {
  let hash = 0;
  for (const ch of url) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  const hue = hash % 360;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 500 400"><rect width="500" height="400" fill="hsl(${hue} 60% 45%)"/><circle cx="250" cy="170" r="80" fill="hsl(${hue} 70% 75%)"/><rect x="130" y="270" width="240" height="130" rx="60" fill="hsl(${hue} 70% 75%)"/></svg>`;
  return { type: "image/svg+xml", body: new TextEncoder().encode(svg).buffer as ArrayBuffer };
}

/** Fetches one photo, or null when it cannot be had (it is then swapped for another question). */
export async function fetchPhoto(url: string, env: { MOLOK_CONTACT?: string; MOLOK_FAKE_IMAGES?: string }): Promise<Photo | null> {
  if (env.MOLOK_FAKE_IMAGES === "1") return placeholder(url);
  try {
    const res = await fetch(url, { headers: { "User-Agent": userAgent(env.MOLOK_CONTACT) }, signal: AbortSignal.timeout(10_000) });
    const type = res.headers.get("content-type") ?? "";
    if (!res.ok || !type.startsWith("image/")) {
      await res.body?.cancel();
      return null;
    }
    const body = await res.arrayBuffer();
    if (body.byteLength < MIN_BYTES || body.byteLength > MAX_BYTES) return null;
    return { type, body };
  } catch {
    return null;
  }
}
