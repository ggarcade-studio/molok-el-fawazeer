// How a photo is named in the Claude edition's packed photo files. The build
// (claude/build.mjs) and the page both use this, so they always agree.

/** The packed photos are split over this many files, so a phone fetches one small file per photo. */
export const PHOTO_CHUNKS = 64;

/**
 * A short name for a photo's address: two 32-bit FNV-1a hashes, 16 hex digits.
 * It says nothing about who is in the photo.
 * @param {string} url
 * @returns {string}
 */
export function photoKey(url) {
  let a = 0x811c9dc5;
  let b = 0x9747b28c;
  for (let i = 0; i < url.length; i++) {
    const c = url.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b ^ c, 0x5bd1e995);
    b ^= b >>> 15;
  }
  return (a >>> 0).toString(16).padStart(8, "0") + (b >>> 0).toString(16).padStart(8, "0");
}

/**
 * Which packed file holds a photo.
 * @param {string} key
 * @returns {number}
 */
export const chunkOf = (key) => parseInt(key.slice(0, 2), 16) % PHOTO_CHUNKS;
