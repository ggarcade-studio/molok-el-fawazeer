"use client";

// A game on one phone, played one of two ways. Pass the phone: it goes round
// the table, and each player gets a question of their own. One judge: the
// judge holds the phone and reads each question out, everyone else answers out
// loud, and the judge gives the points to whoever got it right. No clock;
// knowing the answer is what scores.

import Link from "next/link";
import { useState } from "react";
import { drop } from "@/lib/http";
import { fiftyFifty, judge, present, scoreAnswer, solve, stage, type Staged } from "@/lib/engine";
import { play } from "@/lib/sound";
import { readStored, useStored, writeStored } from "@/lib/storage";
import { fill } from "@/lib/strings";
import { DEAL_PART, DEFAULT_SETTINGS, MAX_PLAYERS, QUESTION_CHOICES, type Answer, type GameSettings, type Question } from "@/lib/types";
import { Board, type Stamp } from "./Board";
import { CrewPicker, useCrew } from "./Crew";
import { Dock } from "./Dock";
import { Close } from "./Icons";
import { Avatar, Confetti, Standings, useWakeLock } from "./Parts";
import { useLang } from "./Providers";
import { SettingsForm } from "./SettingsForm";
import { QuestionLangPicker, QuestionLangToggle, SoundToggle, TopBar } from "./TopBar";

/** Questions for each player when the phone goes round, and for the whole table with one judge. */
const TURN_CHOICES = { pass: [10, 20, 30, 40], judge: QUESTION_CHOICES };

/** Pass the phone round the table, or one judge reads and the others answer out loud. */
type PartyMode = "pass" | "judge";

interface LocalPlayer {
  name: string;
  color: number;
  score: number;
  streak: number;
  fifty: number; // 50:50s left
}

interface Game {
  players: LocalPlayer[];
  questions: Question[];
  index: number; // which question is on the table
  step: "pass" | "ask" | "reveal";
  s: Staged;
  clue: number; // "who am I?": clues shown so far
  locked: boolean; // "who am I?": committed, the choices are open
  mine: Answer | null;
  correct: boolean;
  delta: number;
  cut: number[]; // options a 50:50 took away this turn
  mode: PartyMode;
  judge: string; // one-judge games: the judge's name (the judge does not score)
  winners: number[]; // one-judge games: the players the judge says got it right
  showKey: boolean; // one-judge games: the answer is showing on the judge's phone
}

export function LocalGame() {
  const { lang, t } = useLang();
  const [stage_, setStage] = useState<"setup" | "dealing" | "play" | "over">("setup");
  const [settings, setSettings] = useState<GameSettings>(DEFAULT_SETTINGS);
  const [turns, setTurns] = useState(10);
  const [names, setNames] = useState<string[]>(() => {
    try {
      const saved = JSON.parse(readStored("party-names") ?? "null");
      if (Array.isArray(saved) && saved.length >= 2) return saved.slice(0, MAX_PLAYERS).map(String);
    } catch {
      // fall through to two empty seats
    }
    return ["", ""];
  });
  const [game, setGame] = useState<Game | null>(null);
  const mode: PartyMode = useStored("party-mode") === "judge" ? "judge" : "pass";
  const judgeName = useStored("party-judge") ?? "";
  const [error, setError] = useState(false);
  const crew = useCrew(settings.cats, settings.types);
  useWakeLock(stage_ === "play");

  async function start() {
    setError(false);
    setStage("dealing");
    try {
      // A long game is dealt in parts (src/lib/deal.ts), each with the ids already dealt, so none repeats.
      // One judge: that many questions for the table. Pass the phone: that many each.
      const total = mode === "judge" ? turns : names.length * Math.min(turns, Math.max(...TURN_CHOICES.pass));
      const questions: Question[] = [];
      for (let part = 0; questions.length < total && part < Math.ceil(total / DEAL_PART) + 2; part++) {
        const res = await fetch("/api/deal", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            crew: crew.crew,
            cats: settings.cats,
            types: settings.types,
            mix: settings.mix,
            n: Math.min(DEAL_PART, total - questions.length),
            from: questions.length,
            used: questions.map((q) => q.id),
          }),
        });
        if (!res.ok) {
          drop(res);
          throw new Error(String(res.status));
        }
        const dealt = ((await res.json()) as { questions: Question[] }).questions;
        if (!dealt.length) break; // the library ran short
        questions.push(...dealt.slice(0, total - questions.length));
      }
      // Everyone gets the same number of turns, even if the library ran short.
      const usable = mode === "judge" ? questions : questions.slice(0, Math.floor(questions.length / names.length) * names.length);
      if (!usable.length) throw new Error("no questions");
      writeStored("party-names", JSON.stringify(names));
      setGame({
        players: names.map((name, i) => ({ name: name.trim() || fill(t.playerN, { n: i + 1 }), color: i, score: 0, streak: 0, fifty: 1 })),
        questions: usable,
        index: 0,
        step: mode === "judge" ? "ask" : "pass",
        s: stage(usable[0]),
        clue: 0,
        locked: false,
        mine: null,
        correct: false,
        delta: 0,
        cut: [],
        mode,
        judge: judgeName.trim() || t.judgeDefault,
        winners: [],
        showKey: false,
      });
      setStage("play");
    } catch {
      setError(true);
      setStage("setup");
    }
  }

  // ---------- setup ----------
  if (stage_ === "setup" || stage_ === "dealing" || !game) {
    return (
      <main className="mx-auto flex min-h-dvh w-full max-w-3xl flex-col px-4 pb-10">
        <TopBar />
        <h1 className="display mt-2 text-5xl molok:text-gold classic:text-mango">{t.partyTitle}</h1>
        <p className="mt-1 mb-6 molok:font-semibold molok:text-on-table classic:opacity-80">{mode === "judge" ? t.partyJudgeRule : t.partyRule}</p>

        <div className="flex flex-col gap-6">
          <fieldset>
            <legend className="display mb-2 text-xl">{t.partyModeTitle}</legend>
            <div className="seg classic:flex classic:flex-wrap classic:gap-2" role="radiogroup" aria-label={t.partyModeTitle}>
              {(["pass", "judge"] as const).map((m) => (
                <button key={m} type="button" role="radio" aria-checked={mode === m} className="segb c-chip" data-party-mode={m} onClick={() => writeStored("party-mode", m)}>
                  <span aria-hidden>{m === "pass" ? "📱" : "🧑‍⚖️"}</span>
                  {m === "pass" ? t.partyModePass : t.partyModeJudge}
                </button>
              ))}
            </div>
          </fieldset>

          {mode === "judge" && (
            <label className="flex flex-col gap-2">
              <span className="display text-xl">{t.judgeName}</span>
              <input className="field" value={judgeName} maxLength={16} placeholder={t.judgeDefault} onChange={(e) => writeStored("party-judge", e.target.value)} />
            </label>
          )}
          <fieldset>
            <legend className="display mb-2 text-xl">
              {t.playersTitle}{" "}
              <span className="molok:text-table-muted classic:opacity-60">
                {names.length}/{MAX_PLAYERS}
              </span>
            </legend>
            <ul className="grid gap-2 sm:grid-cols-2">
              {names.map((name, i) => (
                <li key={i} className="flex items-center gap-2">
                  <Avatar name={name || String(i + 1)} color={i} large />
                  <input
                    className="field min-w-0 flex-1"
                    value={name}
                    maxLength={16}
                    placeholder={fill(t.playerN, { n: i + 1 })}
                    aria-label={fill(t.playerN, { n: i + 1 })}
                    onChange={(e) => setNames(names.map((v, j) => (j === i ? e.target.value : v)))}
                  />
                  {names.length > 2 && (
                    <button
                      type="button"
                      className="icon-btn h-10 w-10 flex-none"
                      aria-label={fill(t.removePlayer, { name: name || fill(t.playerN, { n: i + 1 }) })}
                      onClick={() => setNames(names.filter((_, j) => j !== i))}
                    >
                      <Close />
                    </button>
                  )}
                </li>
              ))}
            </ul>
            {names.length < MAX_PLAYERS && (
              <button type="button" className="btn ghost btn-ghost sm btn-small mt-3" onClick={() => setNames([...names, ""])}>
                {t.addPlayer}
              </button>
            )}
          </fieldset>

          <fieldset>
            <legend className="display mb-2 text-xl">{mode === "judge" ? t.lengthTitle : t.turnsTitle}</legend>
            <div className="seg classic:flex classic:flex-wrap classic:gap-2" role="radiogroup" aria-label={mode === "judge" ? t.lengthTitle : t.turnsTitle}>
              {TURN_CHOICES[mode].map((n) => (
                <button key={n} type="button" role="radio" aria-checked={Math.min(turns, Math.max(...TURN_CHOICES[mode])) === n} className="segb c-chip classic:min-w-12 molok:min-w-14 classic:justify-center" onClick={() => setTurns(n)}>
                  {n}
                </button>
              ))}
            </div>
          </fieldset>

          <QuestionLangPicker />
          <SettingsForm value={settings} onChange={(patch) => setSettings({ ...settings, ...patch })} local />
          <CrewPicker {...crew} />

          {error && (
            <p className="panel classic:font-semibold molok:!py-2 molok:font-bold molok:text-red-dk classic:text-tomato" role="alert">
              {t.dealFailed}
            </p>
          )}
          <button type="button" className="btn primary btn-mango big btn-big sticky bottom-3 z-10 w-full sm:w-auto sm:self-start" disabled={stage_ === "dealing" || crew.state?.stock.total === 0} onClick={start}>
            {stage_ === "dealing" ? t.dealing : t.start}
          </button>
        </div>
      </main>
    );
  }

  const ranked = game.players.map((p, i) => ({ key: String(i), name: p.name, color: p.color, score: p.score })).sort((a, b) => b.score - a.score);

  // ---------- final standings ----------
  if (stage_ === "over") {
    const tie = ranked.length > 1 && ranked[0].score === ranked[1].score;
    return (
      <main className="mx-auto flex min-h-dvh w-full max-w-xl flex-col px-4 pb-10">
        <TopBar />
        <Confetti />
        <h1 className="display mt-6 mb-5 text-center text-5xl molok:text-gold classic:text-mango">{tie ? t.tie : fill(t.winner, { name: ranked[0].name })}</h1>
        <Standings rows={ranked} />
        <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:justify-center">
          <button type="button" className="btn primary btn-mango big btn-big" onClick={start}>
            {t.anotherGame}
          </button>
          <Link href={`/${lang}`} className="btn ghost btn-ghost">
            {t.home}
          </Link>
        </div>
      </main>
    );
  }

  // ---------- one judge ----------
  if (game.mode === "judge") {
    const finish = () => {
      play("win");
      void crew.refresh();
      setStage("over");
    };
    return <JudgeTurn game={game} setGame={setGame} crew={crew.crew} finish={finish} quit={() => setStage("setup")} />;
  }

  // ---------- a turn ----------
  const seat = game.index % game.players.length;
  const player = game.players[seat];
  const type = game.s.q.type;
  const revealed = game.step === "reveal";
  const q = present(game.s, { key: `local:${game.index}`, mode: "all", showOptions: type !== "who" || game.locked || revealed, gone: revealed ? [] : game.cut, clue: revealed ? 99 : game.clue, img: game.s.q.img ?? null });
  const lastTurn = game.index + 1 >= game.questions.length;

  const answer = (value: Answer) => {
    if (game.step !== "ask") return;
    const verdict = judge(game.s, value);
    const delta = scoreAnswer({ type, correct: verdict.correct, hits: verdict.hits, clue: game.clue, timeLeft: 0, streak: player.streak });
    play(verdict.correct ? "right" : "wrong");
    const players = game.players.map((p, i) => (i === seat ? { ...p, score: p.score + delta, streak: verdict.correct ? p.streak + 1 : 0 } : p));
    setGame({ ...game, players, step: "reveal", mine: value, correct: verdict.correct, delta });
    // Remember it for this crew, so it does not come up again, and how it went, so the library learns.
    const pick = typeof value === "number" ? game.s.options?.[value]?.en : typeof value === "boolean" ? String(value) : undefined;
    const results = type === "say" || type === "order" ? [] : [{ id: game.s.q.id, correct: verdict.correct, pick }];
    void fetch("/api/seen", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ crew: crew.crew, ids: [game.s.q.id], results }) })
      .then(drop)
      .catch(() => {});
  };

  const next = () => {
    if (lastTurn) {
      play("win");
      void crew.refresh();
      return setStage("over");
    }
    const index = game.index + 1;
    setGame({ ...game, index, step: "pass", s: stage(game.questions[index]), clue: 0, locked: false, mine: null, correct: false, delta: 0, cut: [] });
  };

  const stamp: Stamp | null = revealed ? (game.correct ? "right" : type === "order" && game.delta > 0 ? "almost" : "wrong") : null;

  return (
    <main className="mx-auto flex h-dvh w-full max-w-3xl flex-col gap-2 p-2 sm:p-3">
      <header className="flex items-center justify-between gap-2">
        <button type="button" className="icon-btn text-xl" aria-label={t.quit} onClick={() => setStage("setup")}>
          <Close />
        </button>
        <p className="text-sm font-bold" data-progress>
          {fill(t.turnOf, { i: Math.floor(game.index / game.players.length) + 1, n: game.questions.length / game.players.length })}
        </p>
        <div className="flex items-center gap-2">
          <QuestionLangToggle />
          <SoundToggle />
        </div>
      </header>

      <ul className="flex gap-2 overflow-x-auto pb-1">
        {game.players.map((p, i) => (
          <li key={i} className={`player-chip ${i === seat ? "player-chip-turn" : ""}`} data-player={p.name}>
            <Avatar name={p.name} color={p.color} />
            <span>{p.name}</span>
            <span className="tabular-nums" dir="ltr" data-score>
              {p.score}
            </span>
          </li>
        ))}
      </ul>

      <div className="min-h-0 flex-1">
        {game.step === "pass" ? (
          <section className="interlude">
            <Avatar name={player.name} color={player.color} large />
            <h2 className="display text-5xl">{fill(t.passTo, { name: player.name })}</h2>
          </section>
        ) : (
          <Board key={q.key} q={q} sol={revealed ? solve(game.s) : null} clock={null} stamp={stamp} />
        )}
      </div>

      <footer className="flex flex-col gap-1 pb-1.5">
        <div className="flex min-h-11 items-center justify-between gap-3">
          {revealed && (
            <p className="display animate-pop text-2xl" aria-live="polite" data-mine>
              <span className={game.delta > 0 ? "pill cash molok:!text-lg classic:text-mint" : "molok:text-table-muted classic:opacity-70"} dir="ltr">
                {game.delta > 0 ? `+${game.delta}` : "0"}
              </span>
              {player.streak > 1 && <span className="ms-3 font-sans text-base font-semibold molok:text-table-muted classic:opacity-80">{fill(t.inARow, { n: player.streak })}</span>}
            </p>
          )}
          {game.step === "ask" && q.options && !game.cut.length && (
            <button
              type="button"
              className="btn sm btn-royal btn-small"
              disabled={player.fifty <= 0}
              onClick={() => {
                play("double");
                const cut = fiftyFifty(game.s, []);
                const players = game.players.map((p, i) => (i === seat ? { ...p, fifty: p.fifty - 1 } : p));
                setGame({ ...game, players, cut });
              }}
            >
              {t.fifty}
              <span className="text-xs font-semibold molok:text-ink-2 classic:opacity-75">{fill(t.fiftyLeft, { n: player.fifty })}</span>
            </button>
          )}
          {game.step === "ask" && type === "who" && !game.locked && game.clue < q.clueCount - 1 && (
            <button
              type="button"
              className="btn sm btn-royal btn-small"
              onClick={() => {
                play("clue");
                setGame({ ...game, clue: game.clue + 1 });
              }}
            >
              {t.nextClue}
            </button>
          )}
        </div>
        {game.step === "pass" ? (
          <div className="dock">
            <button
              type="button"
              className="btn primary btn-mango big btn-big min-h-20 w-full"
              onClick={() => {
                play("ask");
                setGame({ ...game, step: "ask" });
              }}
            >
              {t.ready}
            </button>
          </div>
        ) : (
          <Dock
            key={q.key}
            q={q}
            sol={revealed ? solve(game.s) : null}
            mine={game.mine}
            onAnswer={answer}
            tableJudge={type === "say"}
            locked={game.locked}
            onLock={() => {
              play("double");
              setGame({ ...game, locked: true });
            }}
            footer={
              <button type="button" className="btn primary btn-mango big btn-big w-full" onClick={next}>
                {lastTurn ? t.finalResults : t.nextTurn}
              </button>
            }
          />
        )}
      </footer>
    </main>
  );
}

/**
 * One-judge play: the judge's phone shows the question (and its choices, or
 * the things to order) to read out, keeps the answer hidden until the judge
 * wants to check it (the phone may be shown round for a photo), and asks who
 * got it right. Everyone the judge picks earns the question's points.
 */
function JudgeTurn({ game, setGame, crew, finish, quit }: { game: Game; setGame: (game: Game) => void; crew: string; finish: () => void; quit: () => void }) {
  const { t, sayQ } = useLang();
  const type = game.s.q.type;
  const revealed = game.step === "reveal";
  const q = present(game.s, { key: `judge:${game.index}`, mode: "all", showOptions: true, gone: [], clue: revealed ? 99 : game.clue, img: game.s.q.img ?? null });
  const sol = solve(game.s);
  const last = game.index + 1 >= game.questions.length;
  const names = game.winners.map((i) => game.players[i].name);

  const toggle = (i: number) => {
    play("tap");
    setGame({ ...game, winners: game.winners.includes(i) ? game.winners.filter((w) => w !== i) : [...game.winners, i] });
  };

  const award = () => {
    const points = q.points;
    const players = game.players.map((p, i) => (game.winners.includes(i) ? { ...p, score: p.score + points, streak: p.streak + 1 } : { ...p, streak: 0 }));
    play(game.winners.length ? "right" : "wrong");
    setGame({ ...game, players, step: "reveal", delta: game.winners.length ? points : 0, showKey: true });
    // Remember it for this crew, so it does not come up again.
    void fetch("/api/seen", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ crew, ids: [game.s.q.id], results: [] }) })
      .then(drop)
      .catch(() => {});
  };

  const next = () => {
    if (last) return finish();
    const index = game.index + 1;
    play("ask");
    setGame({ ...game, index, step: "ask", s: stage(game.questions[index]), clue: 0, winners: [], showKey: false, delta: 0 });
  };

  return (
    <main className="mx-auto flex h-dvh w-full max-w-3xl flex-col gap-2 p-2 sm:p-3">
      <header className="flex items-center justify-between gap-2">
        <button type="button" className="icon-btn text-xl" aria-label={t.quit} onClick={quit}>
          <Close />
        </button>
        <p className="min-w-0 truncate text-sm font-bold" data-progress>
          {fill(t.questionOf, { i: game.index + 1, n: game.questions.length })}
          <span className="molok:text-table-muted classic:opacity-70"> · {fill(t.judgedBy, { name: game.judge })}</span>
        </p>
        <div className="flex items-center gap-2">
          <QuestionLangToggle />
          <SoundToggle />
        </div>
      </header>

      <ul className="flex gap-2 overflow-x-auto pb-1">
        {game.players.map((p, i) => (
          <li key={i} className={`player-chip ${revealed && game.winners.includes(i) ? "player-chip-turn" : ""}`} data-player={p.name}>
            <Avatar name={p.name} color={p.color} />
            <span>{p.name}</span>
            <span className="tabular-nums" dir="ltr" data-score>
              {p.score}
            </span>
          </li>
        ))}
      </ul>

      <div className="min-h-0 flex-1">
        <Board key={q.key} q={q} sol={revealed ? sol : null} clock={null} stamp={null} banner={revealed ? (names.length ? `👑 ${names.join(" · ")}` : t.nobody) : null} big />
      </div>

      <footer className="flex flex-col gap-1 pb-1.5">
        <div className="flex min-h-11 items-center justify-between gap-3">
          {revealed ? (
            <p className="display animate-pop text-2xl" aria-live="polite" data-mine>
              <span className={game.delta > 0 ? "pill cash molok:!text-lg classic:text-mint" : "molok:text-table-muted classic:opacity-70"} dir="ltr">
                {game.delta > 0 ? `+${game.delta}` : "0"}
              </span>
            </p>
          ) : (
            <button type="button" className="m-btn tag sm tag-ink min-w-0 text-start" aria-pressed={game.showKey} data-judge-key={game.showKey ? "" : undefined} onClick={() => setGame({ ...game, showKey: !game.showKey })}>
              <span className="truncate">{game.showKey ? `${t.judgeKey}: ${sayQ(sol.text)}` : `👁 ${t.judgeReveal}`}</span>
            </button>
          )}
          {!revealed && type === "who" && game.clue < q.clueCount - 1 && (
            <button
              type="button"
              className="btn sm btn-royal btn-small flex-none"
              onClick={() => {
                play("clue");
                setGame({ ...game, clue: game.clue + 1 });
              }}
            >
              {t.nextClue}
            </button>
          )}
        </div>
        {revealed ? (
          <Dock
            key={`${q.key}:reveal`}
            q={q}
            sol={sol}
            mine={null}
            onAnswer={() => {}}
            footer={
              <button type="button" className="btn primary btn-mango big btn-big w-full" onClick={next}>
                {last ? t.finalResults : t.next}
              </button>
            }
          />
        ) : (
          <Dock
            key={q.key}
            q={q}
            sol={null}
            mine={null}
            onAnswer={() => {}}
            readOnly
            panel={
              <div className="flex flex-col gap-2" role="group" aria-label={type === "num" ? t.judgeWhoClosest : t.judgeWho}>
                <p className="text-center font-bold">{type === "num" ? t.judgeWhoClosest : t.judgeWho}</p>
                <div className="flex flex-wrap justify-center gap-2">
                  {game.players.map((p, i) => (
                    <button key={i} type="button" className="chip" aria-pressed={game.winners.includes(i)} data-winner={p.name} onClick={() => toggle(i)}>
                      <Avatar name={p.name} color={p.color} />
                      {p.name}
                    </button>
                  ))}
                </div>
                <button type="button" className="btn primary btn-mango big btn-big w-full" onClick={award}>
                  {game.winners.length ? t.judgeGive : t.nobody}
                </button>
              </div>
            }
          />
        )}
      </footer>
    </main>
  );
}
