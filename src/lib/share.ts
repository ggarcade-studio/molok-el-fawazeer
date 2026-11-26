// The address handed out in invites. Here it is worked out from the page (see
// ShareQr), so this says nothing. The Claude edition (claude/) swaps this
// module for one that builds a link to its published page, since a page on
// claude.ai cannot see its own address.

/** The link for a path such as "/room/ABCD", or null to use the page's own address. */
export function shareLinkFor(path: string): string | null {
  void path;
  return null;
}
