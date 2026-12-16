"use client";

// Small pieces shared by every screen: avatars, the countdown, confetti,
// standings, and the floating reactions.

import { useEffect, useRef, useState } from "react";
import { formatNumber } from "@/lib/engine";
import { play } from "@/lib/sound";
import { fill } from "@/lib/strings";
import { categoryOf, REACTIONS, TEAMS } from "@/lib/types";
import { Crown } from "./Icons";
import { useLang } from "./Providers";

/** Ten player colours that hold their own on the purple background. */
export const PLAYER_COLORS = ["#ffc42e", "#62ccf2", "#ff8a7a", "#45e0a0", "#c9a3ff", "#ff9f43", "#ff86cf", "#a5e86a", "#8fb2ff", "#f2e6c4"];

// Seat and team colours as CSS: the classic theme uses the colours above and in TEAMS,
// the Molok theme sets --seat-N and --team-N to its own (src/app/globals.css).
export const seatColor = (i: number) => `var(--seat-${i % PLAYER_COLORS.length}, ${PLAYER_COLORS[i % PLAYER_COLORS.length]})`;
export const teamColor = (t: number) => `var(--team-${t}, ${TEAMS[t]?.color ?? "currentColor"})`;

export function Avatar({ name, color, large }: { name: string; color: number | string; large?: boolean }) {
  const fill_ = typeof color === "string" ? color : seatColor(color);
  return (
    <span className={`avatar ${large ? "avatar-lg" : ""}`} style={{ "--c": fill_ } as React.CSSProperties} aria-hidden>
      {name.trim().charAt(0).toUpperCase()}
    </span>
  );
}

/**
 * A button that acts on the second tap: the first turns it into `sure`
 * ("tap again to …") for a few seconds. Used instead of a confirm dialog,
 * which phones show badly and some pages (a page on claude.ai) never show.
 */
export function ConfirmButton({ sure, onConfirm, className = "", label, children }: { sure: string; onConfirm: () => void; className?: string; label?: string; children: React.ReactNode }) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const timer = setTimeout(() => setArmed(false), 4000);
    return () => clearTimeout(timer);
  }, [armed]);
  return (
    <button
      type="button"
      className={`${className} ${armed ? "primary btn-mango" : ""}`}
      aria-label={armed ? sure : label}
      title={armed ? sure : label}
      onClick={() => {
        if (!armed) return setArmed(true);
        setArmed(false);
        onConfirm();
      }}
    >
      {armed ? sure : children}
    </button>
  );
}

/** A burst of paper for the winner. */
export function Confetti() {
  const pieces = Array.from({ length: 70 }, (_, i) => i);
  return (
    <div className="confetti" aria-hidden>
      {pieces.map((i) => (
        <i
          key={i}
          style={
            {
              left: `${(i * 37) % 100}%`,
              background: seatColor(i),
              "--dur": `${2.4 + ((i * 13) % 20) / 10}s`,
              "--delay": `${((i * 7) % 15) / 10}s`,
              "--drift": `${((i * 29) % 30) - 15}vw`,
              "--spin": `${360 + ((i * 53) % 720)}deg`,
            } as React.CSSProperties
          }
        />
      ))}
    </div>
  );
}

/**
 * Keeps the screen on while a game is in progress: a phone that dims between
 * questions drops its live feed and misses the next one. Asked again whenever
 * the page comes back into view, since the browser lets go when it is hidden.
 */
export function useWakeLock(active: boolean) {
  useEffect(() => {
    if (!active || typeof navigator === "undefined" || !("wakeLock" in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    let stopped = false;
    const take = async () => {
      if (stopped || document.visibilityState !== "visible") return;
      try {
        lock = await navigator.wakeLock.request("screen");
      } catch {
        // battery saver or a browser that says no: the game still works
      }
    };
    void take();
    document.addEventListener("visibilitychange", take);
    return () => {
      stopped = true;
      document.removeEventListener("visibilitychange", take);
      void lock?.release().catch(() => {});
    };
  }, [active]);
}

/** Milliseconds left until `deadline` (on this device's clock), refreshed ten times a second. */
export function useCountdown(deadline: number, frozen = false): number {
  const [left, setLeft] = useState(() => Math.max(0, deadline - Date.now()));
  useEffect(() => {
    if (frozen) return;
    const tick = () => setLeft(Math.max(0, deadline - Date.now()));
    const id = setInterval(tick, 100);
    const first = setTimeout(tick, 0);
    return () => {
      clearInterval(id);
      clearTimeout(first);
    };
  }, [deadline, frozen]);
  return left;
}

/** The ring that empties as the time runs out, ticking through the last three seconds. */
export function Clock({ deadline, span, frozen, silent }: { deadline: number; span: number; frozen?: boolean; silent?: boolean }) {
  // Full until the clock starts: a buzzer question's clock waits for the question to appear.
  const left = Math.min(span, useCountdown(deadline, frozen));
  const secs = Math.ceil(left / 1000);
  const lastTick = useRef(0);
  useEffect(() => {
    if (silent || frozen || secs > 3 || secs < 1 || secs === lastTick.current) return;
    lastTick.current = secs;
    play("tick");
  }, [secs, silent, frozen]);
  return (
    <div
      className={`clock ${secs <= 3 && !frozen ? "clock-urgent" : ""} ${frozen ? "clock-frozen" : ""}`}
      style={{ "--left": Math.min(1, left / Math.max(1, span)) } as React.CSSProperties}
      role="timer"
      aria-label={String(secs)}
    >
      {secs}
    </div>
  );
}

/** The pause between questions, counted down. */
export function NextIn({ at, last, held }: { at: number; last?: boolean; held?: boolean }) {
  const { t } = useLang();
  const left = useCountdown(at, held);
  return (
    <p className="dock-note" role="status">
      {held ? t.held : last ? t.seeResults : fill(t.nextIn, { n: Math.ceil(left / 1000) })}
    </p>
  );
}

export function CategoryTag({ cat, className = "" }: { cat: string | null; className?: string }) {
  const { say } = useLang();
  const category = categoryOf(cat);
  if (!category) return null;
  return (
    <span className={`pill tag ${className}`}>
      <span aria-hidden>{category.icon}</span>
      {say(category)}
    </span>
  );
}

export interface StandingRow {
  key: string;
  name: string;
  color: number | string;
  score: number;
  note?: string;
}

export function Standings({ rows, highlight, compact }: { rows: StandingRow[]; highlight?: string; compact?: boolean }) {
  const { t } = useLang();
  // Equal scores share a place (1, 1, 3), and everyone level at the top wears the crown.
  const places = rows.map((row) => 1 + rows.filter((other) => other.score > row.score).length);
  return (
    <ol className={`flex w-full flex-col ${compact ? "gap-1.5" : "gap-2"}`}>
      {rows.map((row, i) => (
        <li
          key={row.key}
          data-place={places[i]}
          className={`standing classic:flex classic:items-center classic:gap-3 classic:rounded-2xl classic:px-3 ${compact ? "molok:!py-1 classic:py-1" : "classic:py-2"} ${places[i] === 1 ? "standing-top classic:bg-milk classic:text-ink" : "classic:bg-ink/60"} ${row.key === highlight && places[i] !== 1 ? "standing-you classic:shadow-[inset_0_0_0_2px_var(--color-mango)]" : ""}`}
        >
          <span className="rank c-display classic:w-7 classic:text-center classic:text-2xl">{places[i] === 1 ? <Crown className="molok:text-red-dk classic:mx-auto classic:text-mango-deep" /> : places[i]}</span>
          <Avatar name={row.name} color={row.color} large={!compact} />
          <span className="min-w-0 flex-1 truncate text-start font-bold">
            {row.name}
            {row.note && <span className="ms-2 text-xs molok:font-bold classic:font-semibold molok:text-ink-2 classic:opacity-70">{row.note}</span>}
          </span>
          <span className="display text-2xl tabular-nums" dir="ltr">
            {formatNumber(row.score)}
          </span>
          <span className="text-xs molok:font-bold classic:font-semibold molok:text-ink-2 classic:opacity-70">{t.points}</span>
        </li>
      ))}
    </ol>
  );
}

/** A team's colour and name in the current language. */
export function useTeamName() {
  const { lang, t } = useLang();
  return (team: number) => fill(t.teamName, { name: TEAMS[team]?.[lang] ?? String(team + 1) });
}

export interface Floating {
  id: number;
  emoji: string;
  name: string;
  left: number;
}

/** Reactions floating up the screen. */
export function FloatingReactions({ floating }: { floating: Floating[] }) {
  return (
    <>
      {floating.map((f) => (
        <span key={f.id} className="reaction" style={{ left: `${f.left}%` }}>
          {f.emoji}
          <small>{f.name}</small>
        </span>
      ))}
    </>
  );
}

/** The button that opens the reactions, and the reactions to send. */
export function ReactionButton({ send, corner }: { send: (type: string, extra?: Record<string, unknown>) => void; corner?: boolean }) {
  const { t } = useLang();
  const [open, setOpen] = useState(false);
  return (
    <div className={corner ? "fixed end-4 bottom-4 z-20" : "relative flex-none"}>
      {open && (
        <div className="tray absolute end-0 bottom-14 z-20 flex w-max max-w-[86vw] flex-wrap justify-end gap-2 classic:rounded-2xl classic:bg-ink p-2 classic:shadow-[0_0_0_2px_var(--color-iris)]">
          {REACTIONS.map((emoji) => (
            <button
              key={emoji}
              type="button"
              className="rbtn classic:rounded-xl classic:bg-plum classic:px-3 classic:py-2 classic:text-lg molok:px-2 classic:font-bold"
              onClick={() => {
                send("react", { emoji });
                setOpen(false);
              }}
            >
              {emoji}
            </button>
          ))}
        </div>
      )}
      <button type="button" className="icon-btn text-xl" aria-expanded={open} aria-label={t.react} onClick={() => setOpen(!open)}>
        😂
      </button>
    </div>
  );
}
