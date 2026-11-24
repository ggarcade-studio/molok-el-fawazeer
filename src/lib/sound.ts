"use client";

// Sound effects made on the spot with the Web Audio API: no audio files.

import { useSyncExternalStore } from "react";

const KEY = "molok-fawazeer:muted";
let ctx: AudioContext | null = null;
let muted: boolean | null = null;
const listeners = new Set<() => void>();

function readMuted(): boolean {
  if (muted === null) {
    try {
      muted = localStorage.getItem(KEY) === "1";
    } catch {
      muted = false;
    }
  }
  return muted;
}

export function setMuted(next: boolean) {
  muted = next;
  try {
    localStorage.setItem(KEY, next ? "1" : "0");
  } catch {
    // private mode: the choice lasts for this visit only
  }
  listeners.forEach((fn) => fn());
}

export function useMuted(): boolean {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    readMuted,
    () => false,
  );
}

function audio(): AudioContext | null {
  if (typeof window === "undefined") return null;
  try {
    ctx ??= new AudioContext();
    if (ctx.state === "suspended") void ctx.resume();
    return ctx;
  } catch {
    return null;
  }
}

function tone(freq: number, start: number, length: number, type: OscillatorType = "triangle", gain = 0.16, slideTo?: number) {
  const ac = audio();
  if (!ac) return;
  const t0 = ac.currentTime + start;
  const osc = ac.createOscillator();
  const amp = ac.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t0 + length);
  amp.gain.setValueAtTime(0.0001, t0);
  amp.gain.exponentialRampToValueAtTime(gain, t0 + 0.015);
  amp.gain.exponentialRampToValueAtTime(0.0001, t0 + length);
  osc.connect(amp).connect(ac.destination);
  osc.start(t0);
  osc.stop(t0 + length + 0.02);
}

export type Sound = "tap" | "right" | "wrong" | "tick" | "reveal" | "win" | "double" | "buzz" | "clue" | "round" | "ask";

// A short buzz in the hand for the moments that matter. Muting silences it too.
const VIBRATE: Partial<Record<Sound, number | number[]>> = { buzz: 45, right: 25, wrong: [35, 50, 35] };

export function play(sound: Sound) {
  if (readMuted()) return;
  const pattern = VIBRATE[sound];
  if (pattern && typeof navigator !== "undefined" && "vibrate" in navigator) {
    try {
      navigator.vibrate(pattern);
    } catch {
      // not allowed before the first tap; nothing lost
    }
  }
  switch (sound) {
    case "tap":
      tone(520, 0, 0.07, "square", 0.06);
      break;
    case "tick":
      tone(880, 0, 0.05, "square", 0.05);
      break;
    case "reveal":
      // a quick drum roll before the answer
      for (let i = 0; i < 9; i++) tone(180 + i * 22, i * 0.085, 0.07, "triangle", 0.08);
      break;
    case "right":
      tone(523, 0, 0.12);
      tone(659, 0.09, 0.12);
      tone(784, 0.18, 0.24);
      break;
    case "wrong":
      tone(300, 0, 0.22, "sawtooth", 0.1, 140);
      tone(210, 0.16, 0.34, "sawtooth", 0.1, 90);
      break;
    case "double":
      tone(660, 0, 0.08, "square", 0.07);
      tone(990, 0.07, 0.12, "square", 0.07);
      break;
    case "buzz":
      // the bell on the table
      tone(1320, 0, 0.5, "sine", 0.2);
      tone(1980, 0, 0.35, "sine", 0.08);
      break;
    case "clue":
      tone(740, 0, 0.09, "triangle", 0.1);
      tone(988, 0.08, 0.14, "triangle", 0.1);
      break;
    case "ask":
      tone(440, 0, 0.08, "triangle", 0.1);
      tone(660, 0.07, 0.12, "triangle", 0.1);
      break;
    case "round":
      [392, 523, 659, 784].forEach((f, i) => tone(f, i * 0.1, i === 3 ? 0.4 : 0.12, "triangle", 0.13));
      break;
    case "win":
      [523, 659, 784, 1047, 784, 1047].forEach((f, i) => tone(f, i * 0.13, i === 5 ? 0.5 : 0.14, "triangle", 0.15));
      break;
  }
}
