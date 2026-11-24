import { NextResponse, type NextRequest } from "next/server";

// Two jobs, before any page or API call:
//
// 1. On a public server, MOLOK_PASSWORD keeps strangers out. The browser asks
//    once (any user name, that password) and remembers it for the visit.
// 2. Every page lives under /ar or /en. A link without a language (the home
//    page, or a room link a friend sent) is sent to the visitor's own
//    language: the one they picked last time, or else what their browser asks for.
export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  const password = process.env.MOLOK_PASSWORD;
  if (password && pathname !== "/api/health" && !hasPassword(request, password)) {
    return new NextResponse("ملوك الفوازير: password needed", {
      status: 401,
      headers: { "WWW-Authenticate": 'Basic realm="Molok El-Fawazeer", charset="UTF-8"', "Content-Type": "text/plain; charset=utf-8" },
    });
  }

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

/** True when the request carries the site password (Basic auth, any user name). */
function hasPassword(request: NextRequest, password: string): boolean {
  const header = request.headers.get("authorization") ?? "";
  if (!header.startsWith("Basic ")) return false;
  try {
    const decoded = new TextDecoder().decode(Uint8Array.from(atob(header.slice(6)), (c) => c.charCodeAt(0)));
    const given = decoded.slice(decoded.indexOf(":") + 1);
    // Compare in constant time, so the answer's speed gives nothing away.
    if (given.length !== password.length) return false;
    let diff = 0;
    for (let i = 0; i < given.length; i++) diff |= given.charCodeAt(i) ^ password.charCodeAt(i);
    return diff === 0;
  } catch {
    return false;
  }
}
