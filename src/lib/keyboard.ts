"use client";

import { useEffect, useState } from "react";

/** Less than this is a browser's own bars coming and going, not a keyboard. */
const KEYBOARD_MIN = 120;

/**
 * The part of the screen left above a phone's on-screen keyboard, while it is
 * up: a page as tall as the screen would have its question scrolled away
 * behind the keyboard. Null when there is no keyboard, or `active` is off.
 */
export function useAboveKeyboard(active: boolean): { height: number; top: number } | null {
  const [area, setArea] = useState<{ height: number; top: number } | null>(null);
  useEffect(() => {
    const seen = window.visualViewport;
    if (!active || !seen) return;
    const fit = () => {
      const covered = document.documentElement.clientHeight - seen.height * seen.scale;
      setArea(covered > KEYBOARD_MIN && seen.scale < 1.05 ? { height: Math.round(seen.height), top: Math.round(seen.offsetTop) } : null);
    };
    seen.addEventListener("resize", fit);
    seen.addEventListener("scroll", fit);
    return () => {
      seen.removeEventListener("resize", fit);
      seen.removeEventListener("scroll", fit);
      setArea(null);
    };
  }, [active]);
  return area;
}
