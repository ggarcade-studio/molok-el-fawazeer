"use client";

// The answer dock: the controls for the question on the card, always in the
// same place at the bottom of the screen. Four choices, true/false, a number
// pad, things to tap in order, "I know!" for a "who am I?", or the buzzer.

import { useEffect, useState } from "react";
import { formatNumber } from "@/lib/engine";
import { useDockKeys } from "@/lib/keys";
import { play } from "@/lib/sound";
import { fill } from "@/lib/strings";
import { isOptionType, type Answer, type Bi, type PublicQuestion, type Solution } from "@/lib/types";
import { Check, Close } from "./Icons";
import { Avatar, Clock } from "./Parts";
import { useLang } from "./Providers";

export interface Pick {
  name: string;
  color: number;
}

export interface Guess extends Pick {
  key: string;
  value: number;
  rank: number | null;
  you: boolean;
}

interface DockProps {
  q: PublicQuestion;
  sol: Solution | null;
  /** What the player in front of this screen answered. */
  mine: Answer | null;
  onAnswer: (answer: Answer) => void;
  /** "Who am I?" with everyone answering: commit first, then the choices open. */
  locked?: boolean;
  lockUntil?: number;
  onLock?: () => void;
  /** Buzzer questions. `mine`: you buzzed; `team`: a teammate did and answers for you all; `theirs`: someone else did; `out`: you got it wrong. */
  buzzer?: { state: "open" | "mine" | "team" | "theirs" | "out"; name: string; until: number; span: number; onBuzz: () => void; opensAt?: number };
  /** At the reveal: who chose which option, and everyone's number. */
  picks?: Record<string, Pick[]>;
  guesses?: Guess[];
  /** Shown under the controls at the reveal (the countdown to the next question). */
  footer?: React.ReactNode;
  /** A peek: how the others who answered so far split over the options (true then false). */
  peek?: number[] | null;
  /** Shown under the controls all the time (a one-phone judge's "who got it right?"); the footer shows only after the reveal. */
  panel?: React.ReactNode;
  /** A big screen shows the choices but nobody taps them. */
  readOnly?: boolean;
  /** The show round's judge (the host): what to judge by, who is answering, and the call. */
  judge?: { key: Bi | null; speaker: string | null; until: number; span: number; onRule: (right: boolean) => void };
  /** One phone: the whole table judges a show-round answer. */
  tableJudge?: boolean;
}

function Picks({ list }: { list?: Pick[] }) {
  if (!list?.length) return null;
  return (
    <span className="opt-picks" aria-hidden>
      {list.slice(0, 6).map((p, i) => (
        <Avatar key={i} name={p.name} color={p.color} />
      ))}
    </span>
  );
}

/** The key that presses a control, shown on it where there is a mouse and so a keyboard (see src/lib/keys.ts). */
function Key({ k }: { k: string }) {
  return (
    <kbd className="keycap" dir="ltr" aria-hidden>
      {k}
    </kbd>
  );
}

/** A peek's count on an option: how many of the others picked it so far. */
function Peek({ n }: { n: number | undefined }) {
  if (n === undefined) return null;
  return (
    <span className="peek-count" dir="ltr" aria-hidden>
      👀 {n}
    </span>
  );
}

function Options({ q, sol, mine, onAnswer, picks, readOnly, peek }: Pick_<DockProps, "q" | "sol" | "mine" | "onAnswer" | "picks" | "readOnly" | "peek">) {
  const { sayQ: say, qattrs } = useLang();
  const options = q.options ?? [];
  const done = mine !== null || Boolean(sol) || Boolean(readOnly);
  return (
    <div className="opts">
      {options.map((option, i) => {
        const gone = q.gone.includes(i);
        const right = sol ? sol.right === i : false;
        const chosen = mine === i;
        const state = sol ? (right ? "opt-right opt-keep" : chosen ? "opt-wrong opt-keep" : "opt-dim") : gone ? "opt-gone opt-dim" : chosen ? "opt-mine opt-keep" : mine !== null ? "opt-dim" : readOnly ? "opt-keep" : "";
        const label = say(option);
        return (
          <button key={i} type="button" className={`btn opt ${label.length > 24 ? "opt-long" : ""} ${state}`} disabled={done || gone} aria-pressed={chosen} data-key={i + 1} onClick={() => onAnswer(i)}>
            {!done && !gone && <Key k={String(i + 1)} />}
            <span {...qattrs}>{label}</span>
            {sol && <Picks list={picks?.[String(i)]} />}
            {!sol && peek && <Peek n={peek[i]} />}
          </button>
        );
      })}
    </div>
  );
}

// TypeScript's Pick, renamed because this file has a Pick of its own.
type Pick_<T, K extends keyof T> = { [P in K]: T[P] };

function TrueFalse({ sol, mine, onAnswer, picks, readOnly, peek }: Pick_<DockProps, "sol" | "mine" | "onAnswer" | "picks" | "readOnly" | "peek">) {
  const { t } = useLang();
  const done = mine !== null || Boolean(sol) || Boolean(readOnly);
  const button = (value: boolean) => {
    const right = sol ? sol.right === value : false;
    const chosen = mine === value;
    const state = sol ? (right ? "opt-right opt-keep" : chosen ? "opt-wrong opt-keep" : "opt-dim") : chosen || readOnly ? "opt-keep" : mine !== null ? "opt-dim" : "";
    return (
      <button type="button" className={`btn big btn-big opt ${value ? "btn-mango" : "btn-sky"} ${state}`} disabled={done} aria-pressed={chosen} data-key={value ? 1 : 2} onClick={() => onAnswer(value)}>
        {!done && <Key k={value ? "1" : "2"} />}
        {value ? <Check /> : <Close />}
        {value ? t.tfTrue : t.tfFalse}
        {sol && <Picks list={picks?.[String(value)]} />}
        {!sol && peek && <Peek n={peek[value ? 0 : 1]} />}
      </button>
    );
  };
  return (
    <div className="opts">
      {button(true)}
      {button(false)}
    </div>
  );
}

function NumberPad({ unit, onAnswer }: { unit: Bi | null; onAnswer: (answer: Answer) => void }) {
  const { t, sayQ: say } = useLang();
  const [digits, setDigits] = useState("");
  const press = (d: string) => {
    play("tap");
    setDigits((now) => (now.length >= 10 ? now : now === "0" ? d : now + d));
  };
  return (
    <>
      <p className={`num-display ${digits ? "" : "molok:text-ink-2/50 classic:text-milk/40"}`} dir="ltr" aria-live="polite">
        {digits ? formatNumber(Number(digits)) : "?"}
        {unit && digits && <span className="font-sans text-sm font-bold molok:text-ink-2 classic:opacity-70">{say(unit)}</span>}
      </p>
      <div className="keypad">
        {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((d) => (
          <button key={d} type="button" className="btn key" data-key={d} onClick={() => press(d)}>
            {d}
          </button>
        ))}
        <button type="button" className="btn ghost c-key m-key btn-royal" aria-label={t.numErase} data-key="Backspace" onClick={() => setDigits((now) => now.slice(0, -1))}>
          ⌫
        </button>
        <button type="button" className="btn key" data-key="0" onClick={() => press("0")}>
          0
        </button>
        <button type="button" className="btn primary key molok:!font-sans btn-mango !text-base" disabled={!digits} data-key="Enter" onClick={() => onAnswer(Number(digits))}>
          {t.numSend}
        </button>
      </div>
    </>
  );
}

function OrderPicker({ q, onAnswer }: { q: PublicQuestion; onAnswer: (answer: Answer) => void }) {
  const { t, sayQ: say, qattrs } = useLang();
  const items = q.items ?? [];
  const [seq, setSeq] = useState<number[]>([]);
  const tap = (i: number) => {
    play("tap");
    setSeq((now) => (now.includes(i) ? now.filter((v) => v !== i) : [...now, i]));
  };
  return (
    <>
      <p className="dock-note">{t.orderHint}</p>
      <div className="order-list">
        {items.map((item, i) => (
          <button key={i} type="button" className="btn order-item" aria-pressed={seq.includes(i)} data-key={i + 1} onClick={() => tap(i)}>
            <Key k={String(i + 1)} />
            <span className="order-rank">{seq.includes(i) ? seq.indexOf(i) + 1 : ""}</span>
            <span className="min-w-0 flex-1" {...qattrs}>
              {say(item)}
            </span>
          </button>
        ))}
      </div>
      <div className="mx-auto flex w-full max-w-[30rem] gap-2">
        <button type="button" className="btn ghost btn-ghost sm btn-small" disabled={!seq.length} data-key="Backspace" onClick={() => setSeq([])}>
          {t.orderReset}
        </button>
        <button type="button" className="btn primary btn-mango flex-1" disabled={seq.length !== items.length} data-key="Enter" onClick={() => onAnswer(seq)}>
          {t.orderSend}
        </button>
      </div>
    </>
  );
}

/** An order that has been sent: as chosen, and at the reveal which places were right. */
function OrderGiven({ q, sol, mine }: { q: PublicQuestion; sol: Solution | null; mine: number[] }) {
  const { sayQ: say, qattrs } = useLang();
  const right = sol ? (sol.right as number[]) : null;
  return (
    <ol className="order-list">
      {mine.map((seat, rank) => (
        <li key={seat} className={`btn order-item ${right ? (right[rank] === seat ? "opt-right" : "opt-wrong") : "opt-mine"}`}>
          <span className="order-rank">{rank + 1}</span>
          <span className="min-w-0 flex-1" {...qattrs}>
            {say(q.items?.[seat])}
          </span>
        </li>
      ))}
    </ol>
  );
}

function Guesses({ guesses, unit }: { guesses: Guess[]; unit: Bi | null }) {
  const { sayQ: say } = useLang();
  const sorted = [...guesses].sort((a, b) => (a.rank ?? 99) - (b.rank ?? 99));
  // Room for five: the closest, and always your own.
  const top = sorted.slice(0, 5);
  const you = sorted.find((g) => g.you);
  if (you && !top.includes(you)) top[top.length - 1] = you;
  return (
    <ol className="ranked">
      {top.map((g) => (
        <li key={g.key} className={g.you ? "molok:!bg-gold classic:shadow-[inset_0_0_0_2px_var(--color-mango)]" : ""}>
          <span className={`clue-num ${g.rank === 1 ? "molok:!bg-cash molok:!text-cream classic:!bg-mint" : "molok:!bg-paper classic:!bg-milk/40"}`}>{g.rank}</span>
          <Avatar name={g.name} color={g.color} />
          <span className="min-w-0 flex-1 truncate">{g.name}</span>
          <span className="display text-xl tabular-nums" dir="ltr">
            {formatNumber(g.value)}
          </span>
          {unit && <span className="text-xs molok:font-bold molok:text-ink-2 classic:opacity-70">{say(unit)}</span>}
        </li>
      ))}
    </ol>
  );
}

/** True from `at` on (this device's clock): a buzzer that opens once the question has appeared. */
function useOpenFrom(at: number): boolean {
  const [open, setOpen] = useState(() => Date.now() >= at);
  useEffect(() => {
    const id = setTimeout(() => setOpen(Date.now() >= at), Math.max(0, at - Date.now()) + 20);
    return () => clearTimeout(id);
  }, [at]);
  return open;
}

export function Dock({ q, sol, mine, onAnswer, locked, lockUntil, onLock, buzzer, picks, guesses, footer, panel, readOnly, judge, tableJudge, peek }: DockProps) {
  const { t, sayQ: say } = useLang();
  const buzzOpen = useOpenFrom(buzzer?.opensAt ?? 0);
  useDockKeys();
  const options = isOptionType(q.type);

  let controls: React.ReactNode = null;
  let note: React.ReactNode = null;

  const verdict = (onRule: (right: boolean) => void) => (
    <div className="opts">
      <button type="button" className="btn big btn-big opt opt-right opt-keep" onClick={() => onRule(true)}>
        <Check />
        {t.judgeRight}
      </button>
      <button type="button" className="btn big btn-big opt opt-wrong opt-keep" onClick={() => onRule(false)}>
        <Close />
        {t.judgeWrong}
      </button>
    </div>
  );

  if (q.type === "say" && !sol) {
    // ---- the show round: said out loud, judged ----
    if (judge) {
      const key = judge.key && (
        <p className="pill tag gold tag-ink mx-auto molok:!text-base classic:text-base" data-judge-key>
          {t.judgeKey}: {say(judge.key)}
        </p>
      );
      if (judge.speaker) {
        note = (
          <span className="flex items-center justify-center gap-2">
            <Clock deadline={judge.until} span={judge.span} silent />
            {fill(t.judgeAsk, { name: judge.speaker })}
          </span>
        );
        controls = (
          <>
            {key}
            {verdict(judge.onRule)}
          </>
        );
      } else {
        note = (
          <>
            <b className="block molok:text-gold classic:text-mango">{t.judgeTitle}</b>
            {t.judgeWait}
          </>
        );
        controls = key;
      }
    } else if (tableJudge) {
      note = t.sayAloud;
      controls = verdict((right) => onAnswer(right));
    } else if (buzzer?.state === "mine") {
      note = (
        <span className="flex items-center justify-center gap-2">
          <Clock deadline={buzzer.until} span={buzzer.span} />
          {t.sayAloud}
        </span>
      );
      controls = (
        <p className="display text-center text-6xl" aria-hidden>
          🎤
        </p>
      );
    }
  }

  if (q.type === "say" && !sol && (judge || tableJudge || buzzer?.state === "mine")) {
    // handled above
  } else if (sol) {
    // ---- the reveal ----
    if (q.type === "tf") controls = <TrueFalse sol={sol} mine={mine} onAnswer={onAnswer} picks={picks} />;
    else if (q.type === "num") controls = guesses?.length ? <Guesses guesses={guesses} unit={q.unit} /> : null;
    else if (q.type === "order") controls = Array.isArray(mine) ? <OrderGiven q={q} sol={sol} mine={mine} /> : null;
    else controls = <Options q={q} sol={sol} mine={mine} onAnswer={onAnswer} picks={picks} />;
  } else if (readOnly) {
    // ---- a big screen: the choices for everyone to read ----
    if (q.type === "tf") controls = <TrueFalse sol={null} mine={null} onAnswer={onAnswer} readOnly />;
    else if (options && q.options) controls = <Options q={q} sol={null} mine={null} onAnswer={onAnswer} readOnly />;
  } else if (buzzer && buzzer.state !== "mine") {
    // ---- the buzzer ----
    if (buzzer.state === "open" && !buzzOpen) {
      // The question is still appearing: read it first.
      controls = (
        <button type="button" className="buzzer" disabled>
          {t.buzzWait}
        </button>
      );
      note = t.buzzHint;
    } else if (buzzer.state === "open") {
      controls = (
        <button type="button" className="buzzer" data-key=" " onClick={buzzer.onBuzz}>
          {t.buzz}
        </button>
      );
      note = q.gone.length ? t.stole : t.buzzHint;
    } else if (buzzer.state === "team") {
      // A teammate buzzed: the team sees the choices and can talk it through, and the one who buzzed picks.
      note = (
        <span className="flex items-center justify-center gap-2">
          <Clock deadline={buzzer.until} span={buzzer.span} silent />
          {fill(t.answeringTeam, { name: buzzer.name })}
        </span>
      );
      if (q.type === "tf") controls = <TrueFalse sol={null} mine={null} onAnswer={onAnswer} readOnly />;
      else if (q.options) controls = <Options q={q} sol={null} mine={null} onAnswer={onAnswer} readOnly />;
    } else if (buzzer.state === "theirs") {
      controls = (
        <div className="flex items-center justify-center gap-3">
          <Clock deadline={buzzer.until} span={buzzer.span} silent />
          <p className="display text-2xl">{fill(t.answering, { name: buzzer.name })}</p>
        </div>
      );
    } else {
      note = t.youOut;
    }
  } else if (q.type === "who" && !buzzer && !locked) {
    controls = (
      <button type="button" className="btn primary btn-mango big btn-big min-h-20 w-full flex-col !gap-0" data-key=" " onClick={onLock}>
        {t.whoKnow}
        <span className="font-sans text-sm font-bold classic:opacity-75">{fill(t.whoKnowHint, { n: q.points })}</span>
      </button>
    );
  } else if (q.type === "tf") {
    controls = <TrueFalse sol={null} mine={mine} onAnswer={onAnswer} peek={peek} />;
  } else if (q.type === "num") {
    controls =
      mine === null ? (
        <NumberPad unit={q.unit} onAnswer={onAnswer} />
      ) : (
        <p className="num-display classic:text-mango" dir="ltr">
          {formatNumber(mine as number)}
          {q.unit && <span className="font-sans text-sm font-bold molok:text-ink-2 classic:opacity-70">{say(q.unit)}</span>}
        </p>
      );
  } else if (q.type === "order") {
    controls = Array.isArray(mine) ? <OrderGiven q={q} sol={null} mine={mine} /> : <OrderPicker q={q} onAnswer={onAnswer} />;
  } else {
    controls = <Options q={q} sol={null} mine={mine} onAnswer={onAnswer} peek={peek} />;
    // You buzzed, or committed to a "who am I?": the clock is on you alone.
    const until = buzzer?.state === "mine" ? buzzer.until : q.type === "who" && locked && mine === null ? lockUntil : 0;
    if (until) {
      note = (
        <span className="flex items-center justify-center gap-2">
          <Clock deadline={until} span={buzzer?.span ?? 10_000} />
          {buzzer ? t.youAnswer : t.whoPick}
        </span>
      );
    }
  }
  if (buzzer?.state === "mine" && q.type === "tf" && !sol) {
    note = (
      <span className="flex items-center justify-center gap-2">
        <Clock deadline={buzzer.until} span={buzzer.span} />
        {t.youAnswer}
      </span>
    );
  }

  return (
    <div className="dock">
      {note && (
        <div className="dock-note" role="status">
          {note}
        </div>
      )}
      {controls}
      {panel}
      {sol && footer}
    </div>
  );
}
