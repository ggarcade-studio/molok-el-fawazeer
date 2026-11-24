import { NextResponse, type NextRequest } from "next/server";

// Every page lives under /ar or /en. A link without a language (the home page,
// or a room link a friend sent) is sent to the visitor's own language: the one
// they picked last time, or else what their browser asks for.
export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // Pages only: not the API, Next's own files, or anything with a file extension.
  if (pathname.startsWith("/api/") || pathname.startsWith("/_next/") || pathname.includes(".")) return;
  if (/^\/(ar|en)(\/|$)/.test(pathname)) return;

  const saved = request.cookies.get("lang")?.value;
  const header = (request.headers.get("accept-language") ?? "").toLowerCase();
  const wantsEnglish = header.startsWith("en") && !/(^|,)\s*ar\b/.test(header);
  const lang = saved === "ar" || saved === "en" ? saved : wantsEnglish ? "en" : "ar";

  const url = request.nextUrl.clone();
  url.pathname = `/${lang}${pathname === "/" ? "" : pathname}`;
  return NextResponse.redirect(url);
}
