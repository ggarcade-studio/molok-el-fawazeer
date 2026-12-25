"use client";

// The crew: the group of friends playing. The server remembers which
// questions each crew has been asked, so nothing repeats from one game night
// to the next. Every phone starts with a crew of its own, known only by its
// code; the code opens the same crew on another phone.

import { useCallback, useEffect, useState } from "react";
import { crewIdsIn, crewsInCookie, isCrewId, MAX_MY_CREWS, newCrewId, readCrewCode, showCrewCode } from "@/lib/crew-id";
import { drop } from "@/lib/http";
import { readStored, useStored, writeStored } from "@/lib/storage";
import { fill } from "@/lib/strings";
import type { CrewInfo, QType } from "@/lib/types";
import { ConfirmButton } from "./Parts";
import { useLang } from "./Providers";

interface CrewState {
  crews: CrewInfo[];
  total: number;
  crew: string;
  exists: boolean;
  stock: { total: number; fresh: number };
}

const CHOSEN = "crew";
const MINE = "crews";

/** The crews this phone has the codes of, the chosen one first. */
function myCrews(): string[] {
  let cookies: string[] = [];
  try {
    // The server keeps them in a cookie as well, for when the browser has cleared this page's storage.
    cookies = crewsInCookie(document.cookie);
  } catch {
    // a page inside a frame may not have cookies
  }
  return [...new Set([...crewIdsIn(readStored(CHOSEN), ","), ...crewIdsIn(readStored(MINE), ","), ...cookies])].slice(0, MAX_MY_CREWS);
}

/** Plays as this crew from now on, and remembers its code. */
function choose(id: string) {
  writeStored(MINE, [id, ...myCrews().filter((other) => other !== id)].slice(0, MAX_MY_CREWS).join(","));
  writeStored(CHOSEN, id);
}

/** The chosen crew, this phone's crews, and how many unseen questions fit the given choices. */
export function useCrew(cats: string[] = [], types: QType[] = []) {
  const stored = useStored(CHOSEN);
  // Empty until the page has looked in this phone's storage.
  const crew = isCrewId(stored) ? stored : "";
  const mine = useStored(MINE) ?? "";
  const [state, setState] = useState<CrewState | null>(null);
  const catKey = cats.join(",");
  const typeKey = types.join(",");

  // A phone with no crew yet gets one of its own.
  useEffect(() => {
    if (!isCrewId(readStored(CHOSEN))) choose(myCrews()[0] ?? newCrewId());
  }, [stored]);

  const refresh = useCallback(async () => {
    if (!crew) return;
    try {
      const res = await fetch(`/api/crews?${new URLSearchParams({ crew, mine, cats: catKey, types: typeKey })}`);
      if (res.ok) setState(await res.json());
      else drop(res);
    } catch {
      // the picker simply stays empty
    }
  }, [crew, mine, catKey, typeKey]);

  useEffect(() => {
    const id = setTimeout(refresh, 0);
    return () => clearTimeout(id);
  }, [refresh]);

  return { crew, state, refresh, choose };
}

export function CrewPicker({ crew, state, refresh, choose }: ReturnType<typeof useCrew>) {
  const { t } = useLang();
  const [form, setForm] = useState<"new" | "code" | null>(null);
  const [text, setText] = useState("");
  const [unknown, setUnknown] = useState(false);
  const [copied, setCopied] = useState(false);

  const crews = state?.crews ?? [];
  const seen = crews.find((c) => c.id === crew)?.seen ?? 0;
  const nameOf = (c: { id: string; name: string }) => c.name || (crews.filter((other) => !other.name).length > 1 ? `${t.crewDefault} ${showCrewCode(c.id)}` : t.crewDefault);

  async function post(body: Record<string, unknown>) {
    const res = await fetch("/api/crews", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (res.ok) return await res.json();
    drop(res);
    return null;
  }
  function open(next: "new" | "code" | null) {
    setForm(next);
    setText("");
    setUnknown(false);
  }
  async function add(e: React.FormEvent) {
    e.preventDefault();
    const data = await post({ name: text });
    if (data?.crew) choose(data.crew.id);
    open(null);
  }
  /** Opens a crew made on another phone, if anyone has one with that code. */
  async function enter(e: React.FormEvent) {
    e.preventDefault();
    const id = readCrewCode(text);
    let found = false;
    try {
      const res = id ? await fetch(`/api/crews?${new URLSearchParams({ crew: id })}`) : null;
      if (res?.ok) found = (await res.json()).exists;
      else if (res) drop(res);
    } catch {
      // not found
    }
    if (!id || !found) return setUnknown(true);
    choose(id);
    open(null);
  }
  async function reset() {
    await post({ reset: crew });
    await refresh();
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(showCrewCode(crew));
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // the code is on the screen to read out
    }
  }

  const stock = state?.stock;
  return (
    <section className="panel ticket" aria-label={t.crewTitle}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <label htmlFor="crew" className="display text-2xl molok:text-red">
          {t.crewTitle}
        </label>
        <select id="crew" className="field !w-auto min-w-32 flex-1 !py-1 font-bold" value={crew} onChange={(e) => choose(e.target.value)}>
          {(crews.some((c) => c.id === crew) ? crews : [{ id: crew, name: "" }, ...crews]).map((c) => (
            <option key={c.id} value={c.id} className="classic:bg-plum">
              {nameOf(c)}
            </option>
          ))}
        </select>
      </div>
      {stock && (
        <p className="mt-2 font-bold molok:text-cash-text classic:text-mango" role="status" data-stock={`${stock.fresh}/${stock.total}`}>
          {fill(t.crewStock, { fresh: stock.fresh.toLocaleString("en-US"), total: stock.total.toLocaleString("en-US") })}
        </p>
      )}
      <p className="mt-1 text-sm molok:font-semibold molok:text-ink-2 classic:opacity-75">{t.crewHint}</p>
      {form ? (
        <form className="mt-3 flex flex-col gap-2" onSubmit={form === "new" ? add : enter}>
          <div className="flex gap-2">
            {form === "new" ? (
              <input className="field min-w-0 flex-1" value={text} maxLength={24} autoFocus placeholder={t.crewNamePlaceholder} aria-label={t.crewNamePlaceholder} onChange={(e) => setText(e.target.value)} />
            ) : (
              <input
                className="field min-w-0 flex-1 text-center font-bold"
                dir="ltr"
                value={text}
                maxLength={14}
                autoFocus
                autoCapitalize="characters"
                autoComplete="off"
                spellCheck={false}
                placeholder="A3F91-C2B77"
                aria-label={t.crewCode}
                aria-invalid={unknown}
                onChange={(e) => {
                  setText(e.target.value);
                  setUnknown(false);
                }}
              />
            )}
            <button type="submit" className="btn btn-mango" disabled={!text.trim()}>
              {form === "new" ? t.crewAdd : t.crewOpen}
            </button>
          </div>
          {unknown && (
            <p className="text-sm font-bold molok:text-red-dk classic:text-tomato" role="alert">
              {t.crewUnknown}
            </p>
          )}
          <button type="button" className="btn ghost btn-ghost sm btn-small self-start" onClick={() => open(null)}>
            {t.crewCancel}
          </button>
        </form>
      ) : (
        <>
          {crew && (
            <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-bold" data-crew-code>
              {t.crewCode}:
              <button type="button" className="codechip c-btn btn-ghost btn-small tabular-nums" dir="ltr" aria-label={`${t.crewCode} ${showCrewCode(crew)}`} onClick={copy}>
                {copied ? t.copied : showCrewCode(crew)}
              </button>
            </p>
          )}
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" className="btn ghost btn-ghost sm btn-small" onClick={() => open("new")}>
              {t.crewNew}
            </button>
            <button type="button" className="btn ghost btn-ghost sm btn-small" onClick={() => open("code")}>
              {t.crewHaveCode}
            </button>
            {seen ? (
              <ConfirmButton className="btn ghost btn-ghost sm btn-small" sure={t.crewResetConfirm} onConfirm={reset}>
                {t.crewReset}
              </ConfirmButton>
            ) : (
              <button type="button" className="btn ghost btn-ghost sm btn-small" disabled>
                {t.crewReset}
              </button>
            )}
          </div>
        </>
      )}
    </section>
  );
}
