"use client";

// The question card: what is being asked, in whichever of the nine shapes,
// then the answer and the verdict. Online games, the big screen and one-phone
// games all draw it the same way. The controls live below it, in <Dock>.

import { useEffect, useState } from "react";
import { localValue } from "@/lib/engine";
import { usePhoto } from "@/lib/photo";
import { TYPE_TEXT } from "@/lib/strings";
import type { PublicQuestion, Solution } from "@/lib/types";
import { CategoryTag, Clock } from "./Parts";
import { useLang } from "./Providers";

/** The rubber stamp that lands on the card at the reveal. */
export type Stamp = "right" | "wrong" | "none" | "closest" | "far" | "almost" | "fooled";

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
  /** A buzzer question appearing a word at a time, on this device's clock. */
  reading?: { from: number; until: number } | null;
  /** The answers under the card already show the real one in this phone's language (a bluff question), so the card does not say it again. */
  answerBelow?: boolean;
}

/** How far a question is through appearing, from 0 to 1, refreshed while it appears. */
function useReading(reading: BoardProps["reading"]): number {
  const from = reading?.from ?? 0;
  const until = reading?.until ?? 0;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!until) return;
    const id = setInterval(() => {
      const at = Date.now();
      setNow(at);
      if (at >= until) clearInterval(id);
    }, 80);
    return () => clearInterval(id);
  }, [until]);
  if (!until) return 1;
  return Math.min(1, Math.max(0, (now - from) / Math.max(1, until - from)));
}

const wordsIn = (text: string) => text.split(/\s+/).filter(Boolean).length;

/** Text whose words appear one at a time: word number `first` onwards shows once `shown` passes it. Hidden words keep their place, so nothing moves. */
function Words({ text, first, shown }: { text: string; first: number; shown: number }) {
  if (shown >= first + wordsIn(text)) return <>{text}</>;
  const pieces = text.split(/(\s+)/);
  const before = pieces.map((_, i) => pieces.slice(0, i).filter((p) => p.trim()).length);
  return (
    <>
      {pieces.map((piece, i) =>
        piece.trim() ? (
          <span key={i} className="rd-word" data-on={first + before[i] < shown}>
            {piece}
          </span>
        ) : (
          piece
        ),
      )}
    </>
  );
}

/** How far in a photo starts: fx-zoom's first frame in src/app/globals.css. */
const ZOOM = 4.2;

/** The photo of a picture question: zoomed in on one spot, then pulling out with the clock until all of it shows. */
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
  const zooming = !clear && timing && q.spot;
  // A spot is a place on the photo; the frame crops the photo differently on every screen, so it is worked out here.
  const aim = (img: HTMLImageElement) => {
    const { offsetWidth: w, offsetHeight: h, naturalWidth: nw, naturalHeight: nh } = img;
    if (!q.spot || !nw || !nh || !w || !h) return;
    const pad = q.whole ? 0.05 * w : 0; // the paper around a flag (.pic-whole)
    const sides = [(w - 2 * pad) / nw, (h - 2 * pad) / nh];
    const scale = q.whole ? Math.min(...sides) : Math.max(...sides);
    // Where the spot falls across the frame (0 to 1), then the origin that puts it in the middle of the zoomed-in view.
    const origin = (frame: number, photo: number, at: number, anchor: number) => {
      const centre = (pad + (frame - 2 * pad - photo * scale) * anchor + (at / 100) * photo * scale) / frame;
      return `${100 * Math.min(1, Math.max(0, (centre - 0.5 / ZOOM) / (1 - 1 / ZOOM)))}%`;
    };
    img.style.transformOrigin = `${origin(w, nw, q.spot.x, 0.5)} ${origin(h, nh, q.spot.y, q.whole ? 0.5 : 0.22)}`;
  };
  return (
    <div className={`pic ${q.whole ? "pic-whole" : ""}`}>
      <img
        className={zooming ? `fx-zoom ${clock?.frozen ? "fx-frozen" : ""}` : ""}
        style={timing ? ({ "--dur": `${timing.dur}ms`, "--skip": `-${timing.skip}ms` } as React.CSSProperties) : undefined}
        src={src}
        alt=""
        decoding="async"
        draggable={false}
        onLoad={(e) => aim(e.currentTarget)}
        onError={() => setFailed(true)}
      />
    </div>
  );
}

export function Board({ q, sol, clock, stamp, banner, big, reading, answerBelow }: BoardProps) {
  const { lang, t, ql, sayQ, qattrs } = useLang();
  const text = sayQ(q.text);
  const size = text.length > 105 ? "qtext-small" : text.length > 60 ? "qtext-long" : "";
  // On the buzzer the question appears a word at a time (the words of the
  // text, or of the first "who am I?" clue), then the emoji or the show
  // round's word, and the buzzer opens after that.
  const progress = useReading(sol ? null : reading);
  const readText = q.type === "who" ? sayQ(q.clues[0]) : text;
  const slots = wordsIn(readText.replace(/___/g, " ")) + (q.emoji || q.big ? 1 : 0);
  const shown = progress >= 1 ? Infinity : Math.min(slots, 1 + Math.floor(progress * slots));
  const lastOn = shown > slots - 1;
  const stampText = { right: t.right, wrong: t.wrong, none: t.timeUp, closest: t.closest, far: t.notClosest, almost: t.almost, fooled: t.fooled };

  let body: React.ReactNode;
  if (q.type === "say") {
    // The show round: a word or a category, big, and what to do with it.
    body = (
      <>
        <p className="qask">{TYPE_TEXT[lang].say.ask}</p>
        <h2 className="qtext qtext-long" {...qattrs}>
          <Words text={text} first={0} shown={shown} />
        </h2>
        <p className="say-big rd-word" {...qattrs} data-say={q.kind} data-on={lastOn}>
          {sayQ(q.big)}
        </p>
      </>
    );
  } else if (q.type === "who") {
    const clues = sol?.clues ?? q.clues;
    body = (
      <>
        <h2 className="qtext molok:text-red classic:text-mango">{t.whoTitle}</h2>
        <ol className="clues" {...qattrs}>
          {Array.from({ length: q.clueCount }, (_, i) => (
            <li key={i} className={`clue ${i < clues.length ? "" : "clue-wait"}`}>
              <span className="clue-num">{i + 1}</span>
              <span>{i >= clues.length ? "…" : i === 0 ? <Words text={sayQ(clues[0])} first={0} shown={shown} /> : sayQ(clues[i])}</span>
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
              <span className="display text-xl whitespace-nowrap molok:text-cash-text classic:text-mint">{localValue(sol.values?.[seat] ?? "", ql)}</span>
            </li>
          ))}
        </ol>
      </>
    );
  } else {
    // "Complete the …": the gap fills in with the answer at the reveal.
    const parts = q.type === "fill" || q.type === "bluff" ? text.split("___") : [text];
    const firsts = parts.map((_, i) => wordsIn(parts.slice(0, i).join(" ")));
    body = (
      <>
        {q.type === "pic" && <Photo key={q.key} q={q} clock={clock} clear={Boolean(sol)} />}
        {q.type === "emoji" && (
          <p className="emoji-line rd-word" aria-hidden data-on={lastOn}>
            {q.emoji}
          </p>
        )}
        {q.type !== "pic" && q.type !== "emoji" && !(q.type === "bluff" && sol) && <p className="qask">{q.type === "bluff" && !q.options ? t.bluffWrite : TYPE_TEXT[lang][q.type].ask}</p>}
        <h2 className={`qtext ${q.type === "pic" || q.type === "emoji" ? "qtext-small" : size}`} {...qattrs}>
          {parts.map((part, i) => (
            <span key={i}>
              {i > 0 && (sol ? <span className="molok:text-cash-text classic:text-mint"> {sayQ(sol.text)} </span> : <span className="molok:text-red classic:text-mango"> ــــــ </span>)}
              <Words text={part} first={firsts[i]} shown={shown} />
            </span>
          ))}
        </h2>
        {q.type === "num" && q.unit && !sol && (
          <p className="pill tag" {...qattrs}>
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
        {q.wager && <span className="pill tag red tag-ink">{t.lastQuestion}</span>}
        <span className="flex-1" />
        {!sol && (
          <span className="pill tag gold tag-mango tabular-nums" dir="ltr">
            {q.points}
          </span>
        )}
        {clock && !sol && <Clock deadline={clock.deadline} span={clock.span} frozen={clock.frozen} />}
      </header>

      <div className="qcard-body">{body}</div>

      {banner && (
        <p className="pill tag ink tag-ink absolute start-1/2 top-14 z-[3] max-w-[90%] -translate-x-1/2 molok:!text-sm rtl:translate-x-1/2" role="status">
          <span className="truncate">{banner}</span>
        </p>
      )}

      {/* A sung line or three names have no answer to show: the stamp and the judge's call say it all. */}
      {sol && ((q.type !== "order" && !answerBelow) || sol.note) && !(q.type === "say" && q.kind !== "backwards") && (
        <div className="answer-band">
          {q.type !== "order" && !answerBelow && (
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
        <div className={`stamp ${q.type === "bluff" ? "stamp-corner" : ""} ${stamp === "right" || stamp === "closest" ? "stamp-right" : "stamp-wrong"}`} role="status">
          {stampText[stamp]}
        </div>
      )}
    </section>
  );
}
