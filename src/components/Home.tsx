"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { drop } from "@/lib/http";
import { forgetRoom, lastRoom } from "@/lib/recap";
import { play } from "@/lib/sound";
import { useStored } from "@/lib/storage";
import { FORMAT_TEXT } from "@/lib/strings";
import { FORMATS, type Format } from "@/lib/types";
import { CrewPicker, useCrew } from "./Crew";
import { useLang } from "./Providers";
import { SiteQr } from "./ShareQr";
import { TopBar } from "./TopBar";

const FORMAT_ICON: Record<Format, string> = { all: "🙋", buzz: "🔔" };

/** A way back into the game this browser was in: a closed tab or a dead battery should not end your night. */
function BackToRoom() {
  const { lang, t } = useLang();
  const code = lastRoom(useStored("lastroom"));
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => {
    if (!code) return;
    let cancelled = false;
    fetch(`/api/rooms/${code}`)
      .then((res) => {
        drop(res);
        if (cancelled) return;
        if (res.ok) setOpen(code);
        else if (res.status === 404) forgetRoom(code);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [code]);
  if (!code || open !== code) return null;
  return (
    <Link href={`/${lang}/room/${code}`} className="btn teal btn-sky w-full" data-back-to-room={code}>
      {t.backToRoom} <bdi dir="ltr">{code}</bdi>
    </Link>
  );
}

export function Home() {
  const { lang, t } = useLang();
  const router = useRouter();
  const crew = useCrew();
  const [format, setFormat] = useState<Format>("all");
  const [code, setCode] = useState("");
  const [creating, setCreating] = useState(false);
  const [failed, setFailed] = useState(false);

  async function createRoom() {
    setCreating(true);
    setFailed(false);
    play("tap");
    try {
      const res = await fetch("/api/rooms", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ format, crew: crew.crew }) });
      if (!res.ok) {
        drop(res);
        throw new Error(String(res.status));
      }
      const data = (await res.json()) as { code: string };
      router.push(`/${lang}/room/${data.code}`);
    } catch {
      setFailed(true);
      setCreating(false);
    }
  }

  function joinRoom(e: React.FormEvent) {
    e.preventDefault();
    if (code.length === 4) router.push(`/${lang}/room/${code}`);
  }

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-6xl flex-col px-4 pb-10">
      <TopBar />

      <div className="grid flex-1 items-center gap-8 lg:grid-cols-[minmax(0,6fr)_minmax(0,5fr)] lg:gap-12">
        <section className="rays py-4 lg:py-10">
          <h1
            className={`wordmark c-display classic:flex classic:flex-col classic:leading-[0.95] ${lang === "ar" ? "classic:text-[clamp(4.2rem,20vw,10rem)]" : "classic:text-[clamp(3.4rem,15vw,8rem)]"}`}
            aria-label={t.title}
          >
            <span className="wm-ar classic:text-milk">{t.heroTop}</span>
            <span className="wm-ar flex items-baseline gap-[0.12em] classic:text-mango">
              {t.heroBottom}
              <span className="inline-block rotate-12 text-[0.7em] classic:text-sky" aria-hidden>
                {lang === "ar" ? "؟" : "?"}
              </span>
            </span>
          </h1>
          <p className="ribbon c-display classic:mt-6 classic:text-2xl classic:text-milk molok:mt-5 classic:sm:text-3xl">{t.heroLine}</p>
          <p className="molok:mt-4 classic:mt-3 max-w-[52ch] molok:text-base molok:font-semibold molok:text-on-table classic:opacity-80">{t.heroIntro}</p>
        </section>

        <section className="flex flex-col gap-4" aria-label={t.tagline}>
          <BackToRoom />
          <div className="panel ticket ticket-mango">
            {/* The format is chosen here, before the room exists. */}
            <h2 className="display text-3xl">{t.formatTitle}</h2>
            <div className="mt-3 grid gap-2" role="radiogroup" aria-label={t.formatTitle}>
              {FORMATS.map((id) => (
                <button
                  key={id}
                  type="button"
                  role="radio"
                  aria-checked={format === id}
                  className="format"
                  data-format={id}
                  onClick={() => {
                    setFormat(id);
                    play("tap");
                  }}
                >
                  <span className="text-4xl leading-none" aria-hidden>
                    {FORMAT_ICON[id]}
                  </span>
                  <span className="min-w-0">
                    <span className="display block text-2xl">{FORMAT_TEXT[lang][id].name}</span>
                    <span className="block text-sm leading-snug font-semibold">{FORMAT_TEXT[lang][id].hint}</span>
                  </span>
                </button>
              ))}
            </div>
            <button type="button" className="btn primary btn-ink big btn-big mt-4 w-full" disabled={creating} onClick={createRoom}>
              {creating ? t.creating : t.createRoom}
            </button>
            {failed && (
              <p className="mt-3 font-bold molok:text-red-dk" role="alert">
                {t.createFailed}
              </p>
            )}
            <form className="tear ticket-tear" onSubmit={joinRoom}>
              <label htmlFor="room-code" className="mb-2 block font-bold">
                {t.codeLabel}
              </label>
              <div className="flex gap-2">
                <input
                  id="room-code"
                  className="field code field-on-mango c-display min-w-0 flex-1 molok:text-xl classic:text-center classic:text-2xl classic:tracking-[0.3em] classic:uppercase"
                  dir="ltr"
                  value={code}
                  maxLength={4}
                  inputMode="text"
                  autoCapitalize="characters"
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="ABCD"
                  aria-label={t.codePlaceholder}
                  onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z]/g, ""))}
                />
                <button type="submit" className="btn btn-ink" disabled={code.length !== 4}>
                  {t.joinWithCode}
                </button>
              </div>
            </form>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <CrewPicker {...crew} />
            <div className="panel ticket flex flex-col">
              <h2 className="display text-3xl">{t.modeParty}</h2>
              <p className="mt-1 mb-4 flex-1 text-sm molok:font-semibold molok:text-ink-2 classic:opacity-80">{t.modePartyHint}</p>
              <Link href={`/${lang}/party`} className="btn teal btn-sky">
                {t.modePartyGo}
              </Link>
            </div>
          </div>
        </section>
      </div>

      <section className="mt-10 grid gap-8 border-t-2 border-dashed molok:border-gold/25 classic:border-milk/15 pt-6 lg:grid-cols-[minmax(0,6fr)_minmax(0,5fr)] lg:gap-12">
        <div>
          <h2 className="display mb-3 molok:text-3xl molok:text-gold classic:text-2xl">{t.howTitle}</h2>
          <ul className="flex molok:list-disc flex-col gap-2 molok:ps-5 classic:text-sm molok:text-[15px] molok:font-semibold molok:text-on-table molok:marker:text-gold classic:opacity-85">
            <li>{t.how1}</li>
            <li>{t.how2}</li>
            <li>{t.how3}</li>
            <li>{t.how4}</li>
            <li>{t.how5}</li>
          </ul>
        </div>
        <SiteQr />
      </section>
      <p className="mt-6 max-w-[80ch] text-xs molok:text-table-muted classic:opacity-60">{t.credit}</p>
    </main>
  );
}
