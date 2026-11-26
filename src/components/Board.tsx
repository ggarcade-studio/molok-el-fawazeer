"use client";

// The question card: what is being asked, in whichever of the nine shapes,
// then the answer and the verdict. Online games, the big screen and one-phone
// games all draw it the same way. The controls live below it, in <Dock>.

import { useState } from "react";
import { localValue } from "@/lib/engine";
import { usePhoto } from "@/lib/photo";
import { TYPE_TEXT } from "@/lib/strings";
import type { PublicQuestion, Solution } from "@/lib/types";
import { CategoryTag, Clock } from "./Parts";
import { useLang } from "./Providers";

/** The rubber stamp that lands on the card at the reveal. */
export type Stamp = "right" | "wrong" | "none" | "closest" | "far" | "almost";

interface BoardProps {
  q: PublicQuestion;
  /** The answer, once it may be shown. */
  sol: Solution | null;
  /** The countdown, on this device's clock. Null when there is none. */
  clock: { deadline: number; span: number; frozen?: boolean } | null;
  stamp?: Stamp | null;
  /** A line over the card: who is answering, or that nobody got it. */
  banner?: string | null;
  /** A big screen has no dock under the card, so the things to order are shown on it. */
  big?: boolean;
}

function Photo({ q, clock, clear }: { q: PublicQuestion; clock: BoardProps["clock"]; clear: boolean }) {
  const [failed, setFailed] = useState(false);
  const src = usePhoto(q.img);
  // Where the effect should be by now: a late joiner sees the photo as clear as everyone else does.
  const [timing] = useState(() => (clock ? { dur: clock.span, skip: Math.min(clock.span, Math.max(0, clock.span - (clock.deadline - Date.now()))) } : null));
  if (!src || failed) {
    return (
      <div className={`pic grid place-items-center text-6xl ${src === undefined ? "animate-pulse" : ""}`} aria-hidden>
        🖼️
      </div>
    );
  }
  const fx = !clear && timing && q.fx ? `fx-${q.fx} ${clock?.frozen ? "fx-frozen" : ""}` : "";
  return (
    <div className={`pic ${q.whole ? "pic-whole" : ""}`}>
      <img
        className={fx}
        style={timing ? ({ "--dur": `${timing.dur}ms`, "--skip": `-${timing.skip}ms` } as React.CSSProperties) : undefined}
        src={src}
        alt=""
        decoding="async"
        draggable={false}
        onError={() => setFailed(true)}
      />
    </div>
  );
}

export function Board({ q, sol, clock, stamp, banner, big }: BoardProps) {
  const { lang, t, ql, sayQ, qattrs } = useLang();
  const text = sayQ(q.text);
  const size = text.length > 105 ? "qtext-small" : text.length > 60 ? "qtext-long" : "";
  const stampText = { right: t.right, wrong: t.wrong, none: t.timeUp, closest: t.closest, far: t.notClosest, almost: t.almost };

  let body: React.ReactNode;
  if (q.type === "say") {
    // The show round: a word or a category, big, and what to do with it.
    body = (
      <>
        <p className="qask">{TYPE_TEXT[lang].say.ask}</p>
        <h2 className="qtext qtext-long" {...qattrs}>
          {text}
        </h2>
        <p className="say-big" {...qattrs} data-say={q.kind}>
          {sayQ(q.big)}
        </p>
      </>
    );
  } else if (q.type === "who") {
    const shown = sol?.clues ?? q.clues;
    body = (
      <>
        <h2 className="qtext text-mango">{t.whoTitle}</h2>
        <ol className="clues" {...qattrs}>
          {Array.from({ length: q.clueCount }, (_, i) => (
            <li key={i} className={`clue ${i < shown.length ? "" : "clue-wait"}`}>
              <span className="clue-num">{i + 1}</span>
              <span>{i < shown.length ? sayQ(shown[i]) : "…"}</span>
            </li>
          ))}
        </ol>
      </>
    );
  } else if (q.type === "order" && sol) {
    // The right order, each item with the value that puts it there.
    const order = sol.right as number[];
    body = (
      <>
        <p className="qtext qtext-small" {...qattrs}>
          {text}
        </p>
        <ol className="ranked" {...qattrs}>
          {order.map((seat, rank) => (
            <li key={seat}>
              <span className="clue-num">{rank + 1}</span>
              <span className="min-w-0 flex-1">{sayQ(q.items?.[seat])}</span>
              <span className="display text-xl whitespace-nowrap text-mint">{localValue(sol.values?.[seat] ?? "", ql)}</span>
            </li>
          ))}
        </ol>
      </>
    );
  } else {
    // "Complete the …": the gap fills in with the answer at the reveal.
    const parts = q.type === "fill" ? text.split("___") : [text];
    body = (
      <>
        {q.type === "pic" && <Photo key={q.key} q={q} clock={clock} clear={Boolean(sol)} />}
        {q.type === "emoji" && (
          <p className="emoji-line" aria-hidden>
            {q.emoji}
          </p>
        )}
        {q.type !== "pic" && q.type !== "emoji" && <p className="qask">{TYPE_TEXT[lang][q.type].ask}</p>}
        <h2 className={`qtext ${q.type === "pic" || q.type === "emoji" ? "qtext-small" : size}`} {...qattrs}>
          {parts.map((part, i) => (
            <span key={i}>
              {i > 0 && (sol ? <span className="text-mint"> {sayQ(sol.text)} </span> : <span className="text-mango"> ــــــ </span>)}
              {part}
            </span>
          ))}
        </h2>
        {q.type === "num" && q.unit && !sol && (
          <p className="tag" {...qattrs}>
            {sayQ(q.unit)}
          </p>
        )}
        {q.type === "order" && big && (
          <ul className="ranked" {...qattrs}>
            {q.items?.map((item, i) => (
              <li key={i}>
                <span className="min-w-0 flex-1 text-center">{sayQ(item)}</span>
              </li>
            ))}
          </ul>
        )}
      </>
    );
  }

  return (
    <section className="qcard" aria-live="polite">
      <header className="qcard-top">
        <CategoryTag cat={q.cat} className="min-w-0 [&]:truncate" />
        <span className="pips" aria-label={`${q.d}/3`}>
          {[1, 2, 3].map((n) => (
            <i key={n} className={n <= q.d ? "on" : ""} />
          ))}
        </span>
        {q.wager && <span className="tag tag-ink">{t.lastQuestion}</span>}
        <span className="flex-1" />
        {!sol && (
          <span className="tag tag-mango tabular-nums" dir="ltr">
            {q.points}
          </span>
        )}
        {clock && !sol && <Clock deadline={clock.deadline} span={clock.span} frozen={clock.frozen} />}
      </header>

      <div className="qcard-body">{body}</div>

      {banner && (
        <p className="tag tag-ink absolute start-1/2 top-14 z-[3] max-w-[90%] -translate-x-1/2 rtl:translate-x-1/2" role="status">
          <span className="truncate">{banner}</span>
        </p>
      )}

      {/* A sung line or three names have no answer to show: the stamp and the judge's call say it all. */}
      {sol && (q.type !== "order" || sol.note) && !(q.type === "say" && q.kind !== "backwards") && (
        <div className="answer-band">
          {q.type !== "order" && (
            <>
              <small>{t.theAnswer}</small>
              <b className="answer-text" {...qattrs}>
                {sayQ(sol.text)}
              </b>
            </>
          )}
          {sol.note && (
            <p className="answer-note" {...qattrs}>
              {sayQ(sol.note)}
            </p>
          )}
        </div>
      )}

      {sol && stamp && (
        <div className={`stamp ${stamp === "right" || stamp === "closest" ? "stamp-right" : "stamp-wrong"}`} role="status">
          {stampText[stamp]}
        </div>
      )}
    </section>
  );
}
