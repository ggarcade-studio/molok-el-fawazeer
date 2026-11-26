import { nameFromPath } from "./router";

// The Claude edition's invite links (see src/lib/share.ts): the published
// page's address with the screen as a #name, e.g.
// https://claude.ai/artifact/…#room-ABCD. Set by claude/build.mjs; empty for a
// page that has not been published yet.

declare const __SHARE_URL__: string;

export function shareLinkFor(path: string): string | null {
  const base = typeof __SHARE_URL__ === "string" ? __SHARE_URL__ : "";
  if (!base) return null;
  const name = nameFromPath(path);
  return name ? `${base}#${name}` : base;
}
