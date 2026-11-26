// Where a question's photo is shown from. Here it is simply the address the
// server gave (/api/img/<key>). The Claude edition (claude/) swaps this module
// for one that unpacks the photo from files published with its page.

/** The photo's address; undefined while it is still being fetched, null when there is none. */
export function usePhoto(src: string | null): string | null | undefined {
  return src;
}
