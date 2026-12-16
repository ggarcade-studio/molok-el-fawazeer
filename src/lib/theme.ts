// The game's two looks. Classic, the game's own, is the default; Molok is the
// look every ملوك game shares. The choice is kept in this browser only.

export const THEMES = ["classic", "molok"] as const;
export type Theme = (typeof THEMES)[number];

/** Where the choice is kept: the same key src/lib/storage.ts writes ("theme" under its prefix). */
export const THEME_KEY = "molok-fawazeer:theme";

/** The colour of the browser's bar for each look. */
export const THEME_COLOR: Record<Theme, string> = { classic: "#1c0f45", molok: "#082E22" };

/**
 * Runs in <head> before the first paint and puts the saved look on <html>, so the page
 * never flashes the other one. No attribute means Classic.
 */
export const THEME_SCRIPT = `(function(){try{if(localStorage.getItem(${JSON.stringify(THEME_KEY)})==="molok"){document.documentElement.setAttribute("data-theme","molok");document.addEventListener("DOMContentLoaded",function(){var m=document.querySelector('meta[name="theme-color"]');if(m)m.setAttribute("content",${JSON.stringify(THEME_COLOR.molok)})})}}catch(e){}})()`;
