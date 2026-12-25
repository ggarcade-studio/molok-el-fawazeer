"use client";

// The big screen: a TV or laptop that shows the room to everyone in it. It
// takes no part in the game; phones do the answering. It shows the invite in
// the lobby, then each question, who buzzed, the answer and the scores.

import Link from "next/link";
import { useEffect, useState } from "react";
import { drop } from "@/lib/http";
import { readStored, writeStored } from "@/lib/storage";
import { fill, FORMAT_TEXT } from "@/lib/strings";
import { MAX_PLAYERS, type RoomView } from "@/lib/types";
import { BluffVote } from "./Bluff";
import { Board } from "./Board";
import { Dock } from "./Dock";
import { guessesOf, Interlude, picksOf, useStandings } from "./GameParts";
import { Avatar, Confetti, FloatingReactions, NextIn, Standings, teamColor, useWakeLock } from "./Parts";
import { useLang } from "./Providers";
import { Invite, MiniInvite } from "./ShareQr";
import { Brand, LangSwitch, QuestionLangToggle, SoundToggle } from "./TopBar";
import { useRoom, type Seat } from "./useRoom";

export function ScreenRoom({ code }: { code: string }) {
  const { lang, t } = useLang();
  const [seat, setSeat] = useState<Seat | null>(null);
  const [refused, setRefused] = useState(false);
  const [retry, setRetry] = useState(0);
  useWakeLock(true);

  // A screen takes a seat of its own, remembered so a refresh keeps it.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const saved = JSON.parse(readStored(`screen:${code}`) ?? "null");
        if (saved?.pid && saved?.token && retry === 0) return setSeat(saved);
      } catch {
        // ask for a new one
      }
      try {
        const res = await fetch(`/api/rooms/${code}/screen`, { method: "POST" });
        if (cancelled || !res.ok) {
          drop(res);
          if (!cancelled) setRefused(true);
          return;
        }
        const data = (await res.json()) as Seat;
        writeStored(`screen:${code}`, JSON.stringify(data));
        setSeat(data);
      } catch {
        if (!cancelled) setRefused(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [code, retry]);

  const { view, offset, lost, floating } = useRoom(code, seat, {
    onGone: () => setRefused(true),
    onRefused: (reason) => {
      // A seat from before the server restarted: take a new one, once.
      writeStored(`screen:${code}`, null);
      setSeat(null);
      if (reason === "not-found" || retry > 0) setRefused(true);
      else setRetry(1);
    },
  });

  if (refused || !view) {
    return (
      <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col items-center justify-center gap-5 px-4 text-center">
        <p className="display text-3xl">{refused ? t.screenRefused : lost ? t.reconnecting : t.loading}</p>
        {refused && (
          <Link href={`/${lang}`} className="btn primary btn-mango">
            {t.home}
          </Link>
        )}
      </main>
    );
  }

  return (
    <main className="mx-auto flex h-dvh w-full max-w-[110rem] flex-col gap-3 p-3 lg:p-5">
      {lost && (
        <p className="fixed inset-x-0 top-0 z-50 molok:border-b-2 classic:bg-tomato molok:border-ink molok:bg-red py-1 text-center text-sm font-bold molok:text-cream classic:text-ink" role="status">
          {t.reconnecting}
        </p>
      )}
      <header className="flex items-center justify-between gap-3">
        <Brand />
        <p className="pill tag gold tag-ink molok:!text-sm classic:text-sm">{t.screenBadge}</p>
        <div className="flex items-center gap-2">
          {view.phase !== "lobby" && view.phase !== "done" && (
            <p className="font-bold" data-progress>
              {fill(t.roundOf, { r: view.round + 1, n: view.rounds })}
              {view.q && <span className="molok:text-table-muted classic:opacity-70"> · {fill(t.questionOf, { i: view.qIndex + 1, n: view.perRound })}</span>}
            </p>
          )}
          <span className="codechip c-display classic:rounded-xl classic:bg-plum classic:px-3 classic:py-1 text-2xl classic:tracking-widest" dir="ltr">
            {code}
          </span>
          <LangSwitch />
          <QuestionLangToggle />
          <SoundToggle />
        </div>
      </header>
      <ScreenBody view={view} offset={offset} code={code} />
      <FloatingReactions floating={floating} />
    </main>
  );
}

function ScreenBody({ view, offset, code }: { view: RoomView; offset: number; code: string }) {
  const { lang, t, ql } = useLang();
  const { players, teams } = useStandings(view);
  const q = view.q;
  const asking = view.phase === "question" && q !== null;
  const writing = view.phase === "write" && q !== null;
  const revealed = view.phase === "reveal" && q !== null;

  if (view.phase === "lobby") {
    const format = FORMAT_TEXT[lang][view.format];
    return (
      <div className="grid min-h-0 flex-1 items-center gap-8 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <div className="mx-auto w-full max-w-md">
          <Invite code={code} />
        </div>
        <section className="flex flex-col gap-4">
          <h1 className="display text-6xl molok:text-gold classic:text-mango lg:text-7xl">{t.screenJoin}</h1>
          <p className="text-xl font-semibold molok:text-on-table classic:opacity-85">
            <b className="molok:text-gold classic:text-mango">{format.name}:</b> {format.hint}
          </p>
          <h2 className="display mt-2 text-2xl">
            {t.playersTitle}{" "}
            <span className="molok:text-table-muted classic:opacity-60">
              {view.players.length}/{MAX_PLAYERS}
            </span>
          </h2>
          {view.players.length === 0 && <p className="molok:font-semibold molok:text-table-muted classic:opacity-70">{t.screenWaiting}</p>}
          <ul className="flex flex-wrap gap-3">
            {view.players.map((p) => (
              <li key={p.id} className={`standing classic:flex classic:items-center classic:gap-3 classic:rounded-2xl classic:bg-plum classic:py-2 classic:ps-2 classic:pe-4 text-xl molok:font-extrabold classic:font-bold ${p.online ? "" : "opacity-50"}`}>
                <Avatar name={p.name} color={view.settings.teams && p.team >= 0 ? teamColor(p.team) : p.color} large />
                {p.name}
              </li>
            ))}
          </ul>
        </section>
      </div>
    );
  }

  if (view.phase === "done") {
    const top = teams ?? players;
    const tie = top.length > 1 && top[0].score === top[1].score;
    return (
      <div className="mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col items-center justify-center gap-6 overflow-y-auto">
        <Confetti />
        <h1 className="display text-center text-6xl molok:text-gold classic:text-mango lg:text-7xl">{tie ? t.tie : fill(teams ? t.winnerTeam : t.winner, { name: top[0]?.name ?? "" })}</h1>
        {teams && <Standings rows={teams} />}
        <Standings rows={players} compact={Boolean(teams)} />
      </div>
    );
  }

  // The scoreboard beside the question.
  const side = (
    <aside className="hidden min-h-0 flex-col gap-3 overflow-y-auto lg:flex">
      <h2 className="display text-2xl">{t.standingsTitle}</h2>
      {teams && <Standings rows={teams} compact />}
      <Standings rows={players} compact />
      <MiniInvite code={code} />
    </aside>
  );

  let banner: string | null = null;
  if (view.tiebreak && (asking || revealed)) banner = fill(t.tiebreak, { names: view.players.filter((p) => view.tiebreak!.includes(p.id)).map((p) => p.name).join(" · ") });
  else if (asking && view.buzz) banner = fill(t.answering, { name: view.players.find((p) => p.id === view.buzz!.by)?.name ?? "" });
  else if (asking && q?.type === "say" && view.judge) banner = fill(t.judgedBy, { name: view.players.find((p) => p.id === view.judge)?.name ?? "" });
  else if (asking && q?.mode === "buzz") banner = q.gone.length ? t.stole : t.hiddenOptions;
  else if (revealed && q?.mode === "buzz") {
    const winner = view.players.find((p) => p.correct === true);
    banner = winner ? `👑 ${winner.name}` : t.nobody;
  }

  return (
    <div className="grid min-h-0 flex-1 gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <div className="flex min-h-0 flex-col gap-3">
        <div className="min-h-0 flex-1">
          {q && (asking || writing || revealed) ? (
            <Board key={q.key} q={q} sol={view.sol} clock={asking || writing ? { deadline: view.deadline - offset, span: view.span, frozen: Boolean(view.buzz) } : null} reading={asking && view.reading ? { from: view.reading.from - offset, until: view.reading.until - offset } : null} banner={banner} answerBelow={view.bluff?.lang === ql} big />
          ) : (
            <Interlude view={view} offset={offset} big />
          )}
        </div>
        {q?.type === "bluff" && (asking || revealed) && (
          <div className="mx-auto w-full max-w-4xl">
            <BluffVote key={q.key} view={view} footer={<NextIn at={view.nextAt - offset} held={view.hold} />} />
          </div>
        )}
        {q && q.type !== "bluff" && (asking || revealed) && (q.options || q.type === "tf" || revealed) && (
          <div className="mx-auto w-full max-w-4xl">
            <Dock
              key={q.key}
              q={q}
              sol={view.sol}
              mine={null}
              onAnswer={() => {}}
              picks={revealed ? picksOf(view) : undefined}
              guesses={revealed ? guessesOf(view) : undefined}
              footer={<NextIn at={view.nextAt - offset} held={view.hold} />}
              readOnly
            />
          </div>
        )}
        {(asking || writing) && q?.mode === "all" && (
          <p className="text-center font-bold molok:text-on-table classic:opacity-80" role="status">
            {fill(writing ? t.bluffWrote : t.answeredCount, { n: view.players.filter((p) => p.answered).length, total: view.players.filter((p) => p.online).length })}
          </p>
        )}
      </div>
      {side}
    </div>
  );
}
