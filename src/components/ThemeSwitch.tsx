"use client";

import { useEffect, useRef, useState } from "react";
import { useStored, writeStored } from "@/lib/storage";
import { THEME_COLOR, THEMES, type Theme } from "@/lib/theme";
import { useLang } from "./Providers";

/** The look this browser uses, and a way to change it at once (no reload). */
export function useTheme(): [Theme, (next: Theme) => void] {
  const theme: Theme = useStored("theme") === "molok" ? "molok" : "classic";
  const choose = (next: Theme) => {
    writeStored("theme", next === "molok" ? "molok" : null);
    const root = document.documentElement;
    if (next === "molok") root.setAttribute("data-theme", "molok");
    else root.removeAttribute("data-theme");
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", THEME_COLOR[next]);
  };
  return [theme, choose];
}

// A two-colour dot that shows each look at a glance.
const SWATCH: Record<Theme, string> = {
  classic: "linear-gradient(135deg, #2a1670 50%, #ffc42e 50%)",
  molok: "linear-gradient(135deg, #0e4a36 50%, #fff4d6 50%)",
};

/** The two looks side by side, the current one chosen. */
export function ThemeChoices({ onChosen }: { onChosen?: () => void }) {
  const { t } = useLang();
  const [theme, choose] = useTheme();
  return (
    <div className="flex flex-wrap justify-center gap-2" role="radiogroup" aria-label={t.themeTitle}>
      {THEMES.map((id) => (
        <button
          key={id}
          type="button"
          role="radio"
          aria-checked={theme === id}
          className="chip gap-2"
          data-theme-choice={id}
          onClick={() => {
            choose(id);
            onChosen?.();
          }}
        >
          <span className="h-4 w-4 flex-none rounded-full shadow-[0_0_0_1.5px_currentColor]" style={{ background: SWATCH[id] }} aria-hidden />
          {id === "classic" ? t.themeClassic : t.themeMolok}
        </button>
      ))}
    </div>
  );
}

/** The Theme button on the top bar: opens the two looks to pick from. */
export function ThemeSwitch() {
  const { t } = useLang();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  return (
    <div ref={box} className="relative">
      <button type="button" className="btn ghost btn-ghost sm btn-small max-[420px]:!px-2.5" aria-expanded={open} data-theme-button onClick={() => setOpen(!open)}>
        {t.themeTitle}
      </button>
      {open && (
        <div className="absolute end-0 top-full z-50 mt-2 w-max p-2 classic:rounded-2xl classic:bg-plum classic:shadow-[0_10px_30px_rgb(0_0_0/0.45)] molok:rounded-xl molok:border-2 molok:border-ink molok:bg-paper molok:shadow-[var(--shadow-md)]">
          <ThemeChoices onChosen={() => setOpen(false)} />
        </div>
      )}
    </div>
  );
}
