"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { play, setMuted, useMuted } from "@/lib/sound";
import { Crown, SoundOff, SoundOn } from "./Icons";
import { useLang } from "./Providers";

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
      className="btn btn-ghost btn-small"
      hrefLang={other}
      lang={other}
      onClick={() => {
        document.cookie = `lang=${other};path=/;max-age=31536000;samesite=lax`;
      }}
    >
      {t.langSwitch}
    </Link>
  );
}

export function Brand() {
  const { lang, t } = useLang();
  return (
    <Link href={`/${lang}`} className="display flex items-center gap-2 text-2xl text-milk">
      <Crown className="text-mango" />
      <span>{t.title}</span>
    </Link>
  );
}

/** The header of the pages around a game: home, setup, lobby. */
export function TopBar() {
  return (
    <header className="flex items-center justify-between gap-3 py-4">
      <Brand />
      <div className="flex items-center gap-2">
        <LangSwitch />
        <SoundToggle />
      </div>
    </header>
  );
}
