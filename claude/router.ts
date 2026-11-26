import { useSyncExternalStore } from "react";
import { isLang, type Lang } from "@/lib/types";

// Which screen is showing. The game's own paths (/ar, /ar/party,
// /ar/room/ABCD, /ar/room/ABCD/screen) are kept, but in the address they are
// written as a plain #name ("#ar-room-ABCD"), the only kind of link a page on
// claude.ai passes through. A link without a language ("#room-ABCD", as in
// invites) opens in the language this phone used last.

const LANG_KEY = "molok-fawazeer:lang";

function preferredLang(): Lang {
  try {
    const kept = localStorage.getItem(LANG_KEY) ?? "";
    if (isLang(kept)) return kept;
  } catch {
    // storage blocked
  }
  return typeof navigator !== "undefined" && !navigator.language.toLowerCase().startsWith("ar") && navigator.language ? "en" : "ar";
}

/** "#ar-room-ABCD-screen" → "/ar/room/ABCD/screen". */
export function pathFromName(name: string): string {
  const parts = name.replace(/^#/, "").split("-").filter(Boolean);
  const lang = isLang(parts[0]) ? (parts.shift() as Lang) : preferredLang();
  return `/${[lang, ...parts].join("/")}`;
}

/** "/ar/room/ABCD" → "ar-room-ABCD". */
export const nameFromPath = (path: string) => path.split("/").filter(Boolean).join("-");

export interface Place {
  lang: Lang;
  view: "home" | "party" | "room" | "screen";
  code: string;
}

export function placeOf(path: string): Place {
  const parts = path.split("/").filter(Boolean);
  const lang = isLang(parts[0]) ? (parts[0] as Lang) : preferredLang();
  const code = (parts[2] ?? "").toUpperCase().replace(/[^A-Z]/g, "").slice(0, 4);
  if (parts[1] === "party") return { lang, view: "party", code: "" };
  if (parts[1] === "room" && code.length === 4) return { lang, view: parts[3] === "screen" ? "screen" : "room", code };
  return { lang, view: "home", code: "" };
}

const listeners = new Set<() => void>();
let current = fromLocation();

function fromLocation(): string {
  if (typeof location === "undefined") return "/ar";
  if (location.hash.length > 1) return pathFromName(location.hash);
  // A local test server may open a path directly.
  if (/^\/(ar|en)(\/|$)/.test(location.pathname)) return location.pathname;
  return `/${preferredLang()}`;
}

function remember(path: string) {
  try {
    localStorage.setItem(LANG_KEY, placeOf(path).lang);
  } catch {
    // storage blocked
  }
}

export function navigate(path: string, replace = false) {
  current = path;
  remember(path);
  try {
    const hash = `#${nameFromPath(path)}`;
    if (replace) history.replaceState(null, "", hash);
    else history.pushState(null, "", hash);
  } catch {
    // the frame may refuse; the page still moves
  }
  listeners.forEach((fn) => fn());
}

if (typeof window !== "undefined") {
  const follow = () => {
    current = fromLocation();
    listeners.forEach((fn) => fn());
  };
  window.addEventListener("hashchange", follow);
  window.addEventListener("popstate", follow);
}

const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};

export function usePath(): string {
  return useSyncExternalStore(subscribe, () => current, () => current);
}
