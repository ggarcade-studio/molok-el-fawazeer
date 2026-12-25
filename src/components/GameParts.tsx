"use client";

// Pieces of a room in play that a player's phone and the big screen share:
// the strip of players, the cards between questions, and what the reveal
// needs to know about everyone's answers.

import { formatNumber } from "@/lib/engine";
import { fill } from "@/lib/strings";
import { FOOL_POINTS, TRUTH_POINTS } from "@/lib/bluff";
import { BLUFF_CATEGORY, categoryOf, isHalfTime, type RoomView } from "@/lib/types";
import type { Stamp } from "./Board";
import type { Guess, Pick } from "./Dock";
import { Check, Close } from "./Icons";
import { Avatar, CategoryTag, Clock, Standings, teamColor, useTeamName, type StandingRow } from "./Parts";
import { useLang } from "./Providers";

/** At the reveal: who chose each option (or true/false). */
export function picksOf(view: RoomView): Record<string, Pick[]> {
  const picks: Record<string, Pick[]> = {};
  for (const p of view.players) {
    if (typeof p.answer !== "number" && typeof p.answer !== "boolean") continue;
    (picks[String(p.answer)] ??= []).push({ name: p.name, color: p.color });
  }
  return picks;
}

/** At the reveal of a "closest number" question: everyone's number and place. */
export function guessesOf(view: RoomView): Guess[] {
  if (view.q?.type !== "num") return [];
  return view.players.filter((p) => typeof p.answer === "number").map((p) => ({ key: p.id, name: p.name, color: p.color, value: p.answer as number, rank: p.rank, you: p.id === view.you }));
}

/** The stamp for the player in front of this screen. */
export function stampFor(view: RoomView): Stamp | null {
  const me = view.players.find((p) => p.id === view.you);
  const q = view.q;
  if (!me || !q || view.phase !== "reveal") return null;
  if (me.correct === true) return q.type === "num" ? "closest" : "right";
  if (me.correct === false) {
    if (q.type === "num") return "far";
    if (q.type === "bluff") return "fooled";
    if (q.type === "order" && me.delta > 0) return "almost";
    return "wrong";
  }
  // No answer: a miss when everyone had to answer, nothing when you simply did not buzz.
  return q.mode === "all" ? "none" : null;
}

/** Standings: players by score, and teams by score when there are teams. */
export function useStandings(view: RoomView): { players: StandingRow[]; teams: StandingRow[] | null } {
  const teamName = useTeamName();
  const withTeams = Boolean(view.settings.teams && view.teamScores);
  const players = [...view.players]
    .sort((a, b) => b.score - a.score)
    .map((p) => ({ key: p.id, name: p.name, color: p.color, score: p.score, note: withTeams && p.team >= 0 ? teamName(p.team) : undefined }));
  const teams = withTeams
    ? view
        .teamScores!.map((score, t) => ({ key: `team-${t}`, name: teamName(t), color: teamColor(t), score }))
        .filter((_, t) => view.players.some((p) => p.team === t))
        .sort((a, b) => b.score - a.score)
    : null;
  return { players, teams };
}

/** Everyone at the table with their score, your own chip first. */
export function PlayerStrip({ view }: { view: RoomView }) {
  const teamName = useTeamName();
  const revealed = view.phase === "reveal";
  const ranked = [...view.players].sort((a, b) => b.score - a.score);
  const ordered = [...ranked.filter((p) => p.id === view.you), ...ranked.filter((p) => p.id !== view.you)];
  return (
    <ul className="flex gap-2 overflow-x-auto pb-1">
      {view.settings.teams > 0 &&
        view.teamScores?.map((score, t) =>
          view.players.some((p) => p.team === t) ? (
            <li key={`team-${t}`} className="player-chip" style={{ boxShadow: `inset 0 0 0 2px ${teamColor(t)}` }} data-team={t}>
              <span className="ms-2 font-bold" style={{ color: teamColor(t) }}>
                {teamName(t)}
              </span>
              <span className="tabular-nums" dir="ltr">
                {formatNumber(score)}
              </span>
            </li>
          ) : null,
        )}
      {ordered.map((p) => {
        const you = p.id === view.you;
        return (
          <li key={p.id} className={`player-chip ${you ? "player-chip-turn" : ""} ${p.online ? "" : "player-chip-out"}`} data-player={p.name}>
            <Avatar name={p.name} color={view.settings.teams && p.team >= 0 ? teamColor(p.team) : p.color} />
            <span>{p.name}</span>
            <span className="tabular-nums" dir="ltr" data-score>
              {formatNumber(p.score)}
            </span>
            {revealed ? (
              p.delta !== 0 ? (
                <span className={`tabular-nums ${p.delta > 0 ? "molok:text-cash-text" : "molok:text-red"} ${you ? "" : p.delta > 0 ? "classic:text-mint" : "classic:text-tomato"}`} dir="ltr" data-delta>
                  {p.delta > 0 ? `+${p.delta}` : p.delta}
                </span>
              ) : (
                p.correct === false && <Close className={`molok:text-red ${you ? "" : "classic:text-tomato"}`} />
              )
            ) : p.out ? (
              <Close className={`molok:text-red ${you ? "" : "classic:text-tomato"}`} />
            ) : (
              p.answered && view.buzz?.by !== p.id && <Check className={`molok:text-cash-text ${you ? "classic:text-ink" : "classic:text-mint"}`} />
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** The card between questions: a round's title, the category pick, the bet, the standings. */
export function Interlude({ view, offset, big }: { view: RoomView; offset: number; big?: boolean }) {
  const { t, say } = useLang();
  const standings = useStandings(view);
  const category = categoryOf(view.cat);
  const title = big ? "text-6xl lg:text-8xl" : "text-5xl";

  if (view.phase === "pick" && view.pick) {
    const picker = view.players.find((p) => p.id === view.pick!.by);
    const mine = view.pick.by === view.you;
    return (
      <section className="interlude">
        <Clock deadline={view.pick.until - offset} span={view.span} />
        <h2 className={`display molok:text-red classic:text-mango ${big ? "text-5xl lg:text-7xl" : "text-4xl"}`}>{mine ? t.pickTitle : fill(t.pickWaiting, { name: picker?.name ?? "" })}</h2>
        <p className="text-sm molok:font-bold classic:font-semibold molok:text-ink-2 classic:opacity-75">{t.pickWhy}</p>
        {!mine && (
          <div className="mt-2 flex flex-wrap justify-center gap-2">
            {view.pick.choices.map((cat) => (
              <CategoryTag key={cat} cat={cat} className={big ? "!px-4 !py-2 text-xl" : "text-sm"} />
            ))}
          </div>
        )}
      </section>
    );
  }

  if (view.phase === "wager") {
    return (
      <section className="interlude">
        <Clock deadline={view.deadline - offset} span={view.span} />
        <h2 className={`display molok:text-red classic:text-mango ${title}`}>{t.wagerTitle}</h2>
        <p className="font-bold">
          {t.wagerCat}: <CategoryTag cat={view.cat} className="text-base" />
        </p>
        <p className="max-w-[40ch] text-sm molok:font-bold classic:font-semibold molok:text-ink-2 classic:opacity-80">{t.wagerHint}</p>
      </section>
    );
  }

  if (view.phase === "scores") {
    return (
      <section className="interlude !justify-start overflow-y-auto">
        <h2 className={`display molok:text-red classic:text-mango ${big ? "text-5xl" : "text-3xl"}`}>{t.standingsTitle}</h2>
        <p className="text-sm molok:font-bold classic:font-semibold molok:text-ink-2 classic:opacity-75">{fill(t.afterRound, { n: view.round + 1 })}</p>
        {isHalfTime(view.round, view.rounds) && (
          <div className="flex flex-col items-center gap-2" role="status" data-half-time>
            <p className="ribbon tag tag-mango classic:text-base">☕ {t.halfTime}</p>
            <p className="max-w-xs text-center text-sm font-bold molok:text-ink">{t.halfTimeNote}</p>
          </div>
        )}
        <div className="w-full max-w-xl">
          <Standings rows={standings.teams ?? standings.players} highlight={view.you} compact={!big} />
        </div>
      </section>
    );
  }

  // The round's title card.
  return (
    <section className="interlude">
      <p className="ribbon tag tag-mango classic:text-base">{view.round === view.rounds - 1 ? t.lastRound : fill(t.roundN, { n: view.round + 1 })}</p>
      <p className="interlude-icon" aria-hidden>
        {category?.icon}
      </p>
      <h2 className={`display ${title}`}>{say(category)}</h2>
      {view.cat === BLUFF_CATEGORY.id && (
        <div className={`max-w-[36ch] text-balance font-bold molok:text-ink ${big ? "text-2xl" : "text-base"}`} data-bluff-rules>
          <p>{t.bluffRule1}</p>
          <p className="mt-1">{fill(t.bluffRule2, { truth: TRUTH_POINTS, fool: FOOL_POINTS })}</p>
        </div>
      )}
    </section>
  );
}
