"use client";

// The controls of a bluff question, under the card: first a box to make an
// answer up in, then every answer to vote on, and at the reveal who made up
// what and who fell for it.

import { useEffect, useRef, useState } from "react";
import { LIE_MAX } from "@/lib/bluff";
import { useDockKeys } from "@/lib/keys";
import { play } from "@/lib/sound";
import { fill, STRINGS } from "@/lib/strings";
import type { RoomView } from "@/lib/types";
import { Check } from "./Icons";
import { Avatar, teamColor } from "./Parts";
import { useLang } from "./Providers";

/** Everyone's answers are in one language: the round's, whatever this phone shows. */
const wordsIn = (lang: "ar" | "en") => ({ lang, dir: lang === "ar" ? ("rtl" as const) : ("ltr" as const) });

export function LieBox({ view, send }: { view: RoomView; send: (type: string, extra?: Record<string, unknown>) => void }) {
  const { t } = useLang();
  const [text, setText] = useState("");
  /** The try the server is looking at, so its "no" is not shown over a new one. */
  const [tried, setTried] = useState<string | null>(null);
  const box = useRef<HTMLInputElement>(null);
  const lang = view.bluff?.lang ?? "ar";
  const { lie, lieNote } = view.yours;

  // With a keyboard at hand, start typing at once. On a phone that would throw the on-screen one up before the question is read.
  useEffect(() => {
    if (window.matchMedia("(hover: hover) and (pointer: fine)").matches) box.current?.focus();
  }, []);

  if (lie) {
    const here = view.players.filter((p) => p.online);
    return (
      <div className="dock" data-lie-sent>
        <p className="text-center font-bold">
          {t.bluffSent}: <bdi {...wordsIn(lang)}>{lie}</bdi>
        </p>
        <p className="dock-note" role="status">
          {t.waitingOthers} {fill(t.bluffWrote, { n: here.filter((p) => p.answered).length, total: here.length })}
        </p>
      </div>
    );
  }
  const refused = lieNote && tried === text.trim() ? { empty: t.bluffEmpty, lang: STRINGS[lang].bluffLang, truth: t.bluffTruth }[lieNote] : null;
  return (
    <form
      className="dock"
      onSubmit={(e) => {
        e.preventDefault();
        const lie = text.trim();
        if (!lie) return;
        play("tap");
        setTried(lie);
        send("lie", { text: lie });
      }}
    >
      {refused ? (
        <p className="dock-note !font-bold molok:!text-gold classic:!text-mango" role="alert" data-lie-note={lieNote}>
          {refused}
        </p>
      ) : (
        <p className="dock-note" {...wordsIn(lang)}>
          {STRINGS[lang].bluffLangHint}
        </p>
      )}
      <div className="flex gap-2">
        <input
          ref={box}
          className="field min-w-0 flex-1 !text-lg font-bold"
          {...wordsIn(lang)}
          value={text}
          maxLength={LIE_MAX}
          enterKeyHint="send"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          placeholder={STRINGS[lang].bluffPlaceholder}
          aria-label={t.bluffPlaceholder}
          aria-invalid={Boolean(refused)}
          onChange={(e) => setText(e.target.value)}
        />
        <button type="submit" className="btn primary btn-mango" disabled={!text.trim()}>
          {t.numSend}
        </button>
      </div>
    </form>
  );
}

/** Every answer on the table: to tap, or at the reveal with who made it up and who picked it. */
export function BluffVote({ view, onAnswer, footer }: { view: RoomView; onAnswer?: (at: number) => void; footer?: React.ReactNode }) {
  const { t } = useLang();
  useDockKeys();
  const { q, sol, bluff } = view;
  if (!q?.options || !bluff) return null;
  const { own } = view.yours;
  const me = view.players.find((p) => p.id === view.you);
  const mine = view.yours.answer ?? me?.answer ?? null;
  const screen = view.role === "screen";
  // At a full table's reveal: the real one, those that fooled someone, and your own. The rest fooled nobody.
  const many = q.options.length > 6;
  const shown = q.options.map((_, i) => i).filter((i) => !sol || !many || sol.right === i || own === i || view.players.some((p) => p.answer === i));
  const chip = (id: string) => {
    const p = view.players.find((one) => one.id === id);
    return p && { name: p.name, color: view.settings.teams && p.team >= 0 ? teamColor(p.team) : p.color };
  };
  return (
    <div className="dock bluff-dock">
      <div className="opts bluff-opts" data-many={shown.length > 6}>
        {shown.map((i) => {
          const option = q.options![i];
          const right = sol?.right === i;
          const votes = sol ? view.players.filter((p) => p.answer === i) : [];
          const authors = (bluff.authors?.[i] ?? []).map(chip).filter((p) => p !== undefined);
          const state = sol ? (right ? "opt-right" : votes.length ? "opt-wrong" : "") : mine === i ? "opt-mine" : mine !== null || own === i ? "opt-dim" : "";
          return (
            <button
              key={i}
              type="button"
              className={`btn opt bluff-opt ${option.ar.length > 22 ? "opt-long" : ""} ${state === "opt-dim" ? "" : sol || screen || mine === i ? "opt-keep" : ""} ${state}`}
              disabled={Boolean(sol) || screen || mine !== null || own === i}
              aria-pressed={mine === i}
              data-key={i < 9 ? i + 1 : undefined}
              data-picked={votes.length > 0}
              data-bluff={sol ? (right ? "real" : authors.length ? "lie" : "game") : undefined}
              onClick={() => onAnswer?.(i)}
            >
              <span {...wordsIn(bluff.lang)}>{option[bluff.lang]}</span>
              {!sol && own === i && <small>{t.bluffOwn}</small>}
              {sol && (
                <small className="flex items-center justify-center gap-1">
                  {right ? (
                    <>
                      <Check /> {t.bluffReal}
                    </>
                  ) : (
                    <span className="min-w-0 truncate">🤥 {authors.length ? authors.map((p, n) => <bdi key={n}>{(n ? " · " : "") + p.name}</bdi>) : t.bluffGame}</span>
                  )}
                </small>
              )}
              {votes.length > 0 && (
                <span className="opt-picks" aria-hidden>
                  {votes.slice(0, 8).map((p) => (
                    <Avatar key={p.id} {...chip(p.id)!} />
                  ))}
                </span>
              )}
            </button>
          );
        })}
      </div>
      {sol && footer}
    </div>
  );
}

/** How many rivals fell for the answer this player made up. */
export function fooledBy(view: RoomView): number {
  const { own } = view.yours;
  const me = view.players.find((p) => p.id === view.you);
  if (own === null || !me || view.phase !== "reveal") return 0;
  return view.players.filter((p) => p.id !== me.id && p.answer === own && (me.team < 0 || p.team !== me.team)).length;
}
