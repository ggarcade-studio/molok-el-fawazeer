/**
 * Lets a reply go unread. A browser can keep a compressed reply open until its
 * body is read, and Cloudflare compresses even the smallest replies, so a
 * reply nobody reads (a 404, the answer to a move) would stay an open request.
 */
export const drop = (res: Response) => void res.body?.cancel().catch(() => {});
