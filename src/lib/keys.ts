"use client";

// Playing with a keyboard on a laptop. Every control in the dock that has a
// key carries it as data-key; pressing it does what a click on it would.

import { useEffect } from "react";

const WESTERN: Record<string, string> = Object.fromEntries([..."٠١٢٣٤٥٦٧٨٩"].map((d, i) => [d, String(i)]));

export function useDockKeys() {
  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      if (e.repeat || e.ctrlKey || e.altKey || e.metaKey || e.defaultPrevented) return;
      const at = e.target as HTMLElement;
      if (at.closest("input, textarea, select, [contenteditable]") || document.querySelector('[role="dialog"]')) return;
      const key = WESTERN[e.key] ?? e.key;
      // Someone moving through the page with Tab presses the button they are on.
      if ((key === " " || key === "Enter") && at.matches("button:focus-visible, a:focus-visible")) return;
      const control = [...document.querySelectorAll<HTMLButtonElement>(".dock [data-key]")].find((b) => b.dataset.key === key && !b.disabled);
      if (!control) return;
      e.preventDefault();
      // A button clicked earlier with the mouse still has the focus and would take the Space as well.
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      control.click();
    };
    document.addEventListener("keydown", press);
    return () => document.removeEventListener("keydown", press);
  }, []);
}
