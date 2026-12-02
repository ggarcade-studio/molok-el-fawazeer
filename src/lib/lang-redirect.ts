// Every page lives under /ar or /en. A link without a language (the home page,
// or a room link a friend sent) is sent to the visitor's own language: the one
// they picked last time, or else what their browser asks for. Used by
// src/proxy.ts on the Node server and by the Worker on Cloudflare.

import type { Lang } from "./types";

/** The address to send a page request to, or null when it already has a language or is not a page. */
export function langRedirect(pathname: string, savedLang: string | undefined, acceptLanguage: string | null): string | null {
  // Pages only: not the API, Next's own files, or anything with a file extension.
  if (pathname.startsWith("/api/") || pathname.startsWith("/_next/") || pathname.includes(".")) return null;
  if (/^\/(ar|en)(\/|$)/.test(pathname)) return null;

  const header = (acceptLanguage ?? "").toLowerCase();
  const wantsEnglish = header.startsWith("en") && !/(^|,)\s*ar\b/.test(header);
  const lang: Lang = savedLang === "ar" || savedLang === "en" ? savedLang : wantsEnglish ? "en" : "ar";
  return `/${lang}${pathname === "/" ? "" : pathname}`;
}
