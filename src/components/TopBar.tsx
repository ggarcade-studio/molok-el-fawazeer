"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { play, setMuted, useMuted } from "@/lib/sound";
import { writeStored } from "@/lib/storage";
import { Crown, SoundOff, SoundOn } from "./Icons";
import { useLang } from "./Providers";
import { ThemeSwitch } from "./ThemeSwitch";

export function SoundToggle() {
  const { t } = useLang();
  const muted = useMuted();
  return (
    <button
      type="button"
      className="icon-btn text-xl"
      aria-label={t.sound}
      aria-pressed={!muted}
      onClick={() => {
        setMuted(!muted);
        if (muted) play("tap");
      }}
    >
      {muted ? <SoundOff /> : <SoundOn />}
    </button>
  );
}

/** Switches language and keeps you on the same page. */
export function LangSwitch() {
  const { lang, t } = useLang();
  const pathname = usePathname() ?? `/${lang}`;
  const other = lang === "ar" ? "en" : "ar";
  const href = `/${other}${pathname.replace(/^\/(ar|en)/, "")}`;
  return (
    <Link
      href={href}
      className="btn ghost btn-ghost sm btn-small max-[420px]:!px-2.5"
      hrefLang={other}
      lang={other}
      onClick={() => {
        document.cookie = `lang=${other};path=/;max-age=31536000;samesite=lax`;
        // Switching the whole page switches the questions with it.
        writeStored("qlang", other);
      }}
    >
      {t.langSwitch}
    </Link>
  );
}

/** Swaps the language of the questions on this phone only, mid-game, without leaving the page. */
export function QuestionLangToggle() {
  const { t, ql, setQl } = useLang();
  const next = ql === "ar" ? "en" : "ar";
  return (
    <button
      type="button"
      className="icon-btn display text-lg"
      aria-label={t.qlang}
      title={t.qlang}
      data-qlang={ql}
      lang={next}
      onClick={() => {
        setQl(next);
        play("tap");
      }}
    >
      {next === "en" ? "EN" : "ع"}
    </button>
  );
}

/** The same choice in the lobby, spelled out, with a line on what it does. */
export function QuestionLangPicker() {
  const { t, ql, setQl } = useLang();
  return (
    <section>
      <h2 className="display mb-2 text-xl">{t.qlangTitle}</h2>
      <div className="seg classic:flex classic:gap-2" role="radiogroup" aria-label={t.qlangTitle}>
        {(["ar", "en"] as const).map((code) => (
          <button key={code} type="button" role="radio" aria-checked={ql === code} lang={code} className="segb c-chip" onClick={() => setQl(code)}>
            {code === "ar" ? "عربي" : "English"}
          </button>
        ))}
      </div>
      <p className="mt-2 text-xs molok:text-table-muted classic:opacity-70">{t.qlangHint}</p>
    </section>
  );
}

export function Brand() {
  const { lang, t } = useLang();
  return (
    // The name in English is longer, and on a narrow phone it shares the bar with three buttons.
    <Link
      href={`/${lang}`}
      className={`brand c-display flex min-w-0 items-center gap-2 whitespace-nowrap classic:text-2xl classic:text-milk max-[420px]:gap-1.5 ${lang === "ar" ? "max-[420px]:classic:text-xl max-[420px]:molok:text-[25px]" : "max-[420px]:classic:text-base max-[420px]:molok:text-[17px]"}`}
    >
      <Crown className="molok:text-[0.8em] molok:text-gold classic:text-mango" />
      <span>{t.title}</span>
    </Link>
  );
}

/** The header of the pages around a game: home, setup, lobby. */
export function TopBar() {
  return (
    <header className="flex items-center justify-between gap-2 py-4">
      <Brand />
      <div className="flex flex-none items-center gap-1.5 sm:gap-2">
        <ThemeSwitch />
        <LangSwitch />
        <SoundToggle />
      </div>
    </header>
  );
}
