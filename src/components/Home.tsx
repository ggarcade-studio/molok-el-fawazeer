"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { drop } from "@/lib/http";
import { play } from "@/lib/sound";
import { FORMAT_TEXT } from "@/lib/strings";
import { FORMATS, type Format } from "@/lib/types";
import { CrewPicker, useCrew } from "./Crew";
import { useLang } from "./Providers";
import { SiteQr } from "./ShareQr";
import { TopBar } from "./TopBar";

const FORMAT_ICON: Record<Format, string> = { all: "🙋", buzz: "🔔" };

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
          <h1 className={`display flex flex-col leading-[0.95] ${lang === "ar" ? "text-[clamp(4.2rem,20vw,10rem)]" : "text-[clamp(3.4rem,15vw,8rem)]"}`} aria-label={t.title}>
            <span className="text-milk">{t.heroTop}</span>
            <span className="flex items-baseline gap-[0.12em] text-mango">
              {t.heroBottom}
              <span className="inline-block rotate-12 text-[0.7em] text-sky" aria-hidden>
                {lang === "ar" ? "؟" : "?"}
              </span>
            </span>
          </h1>
          <p className="display mt-6 text-2xl text-milk sm:text-3xl">{t.heroLine}</p>
          <p className="mt-3 max-w-[52ch] opacity-80">{t.heroIntro}</p>
        </section>

        <section className="flex flex-col gap-4" aria-label={t.tagline}>
          <div className="ticket ticket-mango">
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
            <button type="button" className="btn btn-ink btn-big mt-4 w-full" disabled={creating} onClick={createRoom}>
              {creating ? t.creating : t.createRoom}
            </button>
            {failed && (
              <p className="mt-3 font-bold" role="alert">
                {t.createFailed}
              </p>
            )}
            <form className="ticket-tear" onSubmit={joinRoom}>
              <label htmlFor="room-code" className="mb-2 block font-bold">
                {t.codeLabel}
              </label>
              <div className="flex gap-2">
                <input
                  id="room-code"
                  className="field field-on-mango display min-w-0 flex-1 text-center text-2xl tracking-[0.3em] uppercase"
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
            <div className="ticket flex flex-col">
              <h2 className="display text-3xl">{t.modeParty}</h2>
              <p className="mt-1 mb-4 flex-1 text-sm opacity-80">{t.modePartyHint}</p>
              <Link href={`/${lang}/party`} className="btn btn-sky">
                {t.modePartyGo}
              </Link>
            </div>
          </div>
        </section>
      </div>

      <section className="mt-10 grid gap-8 border-t-2 border-dashed border-milk/15 pt-6 lg:grid-cols-[minmax(0,6fr)_minmax(0,5fr)] lg:gap-12">
        <div>
          <h2 className="display mb-3 text-2xl">{t.howTitle}</h2>
          <ul className="flex flex-col gap-2 text-sm opacity-85">
            <li>{t.how1}</li>
            <li>{t.how2}</li>
            <li>{t.how3}</li>
            <li>{t.how4}</li>
          </ul>
        </div>
        <SiteQr />
      </section>
      <p className="mt-6 max-w-[80ch] text-xs opacity-60">{t.credit}</p>
    </main>
  );
}
