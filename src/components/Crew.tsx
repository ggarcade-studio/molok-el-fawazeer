"use client";

// The crew: the group of friends playing. The server remembers which
// questions each crew has been asked, so nothing repeats from one game night
// to the next. Most people only ever need the one crew that is there already.

import { useCallback, useEffect, useState } from "react";
import { drop } from "@/lib/http";
import { useStored, writeStored } from "@/lib/storage";
import { fill } from "@/lib/strings";
import type { CrewInfo, QType } from "@/lib/types";
import { ConfirmButton } from "./Parts";
import { useLang } from "./Providers";

interface CrewState {
  crews: CrewInfo[];
  total: number;
  stock: { total: number; fresh: number };
}

/** The chosen crew, every crew the server knows, and how many unseen questions fit the given choices. */
export function useCrew(cats: string[] = [], types: QType[] = []) {
  const crew = useStored("crew") ?? "main";
  const [state, setState] = useState<CrewState | null>(null);
  const catKey = cats.join(",");
  const typeKey = types.join(",");

  const refresh = useCallback(async () => {
    try {
      const res = await fetch(`/api/crews?${new URLSearchParams({ crew, cats: catKey, types: typeKey })}`);
      if (res.ok) setState(await res.json());
      else drop(res);
    } catch {
      // the picker simply stays empty
    }
  }, [crew, catKey, typeKey]);

  useEffect(() => {
    const id = setTimeout(refresh, 0);
    return () => clearTimeout(id);
  }, [refresh]);

  return { crew, state, refresh, choose: (id: string) => writeStored("crew", id) };
}

export function CrewPicker({ crew, state, refresh, choose }: ReturnType<typeof useCrew>) {
  const { t } = useLang();
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");

  async function post(body: Record<string, unknown>) {
    const res = await fetch("/api/crews", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (res.ok) return await res.json();
    drop(res);
    return null;
  }
  async function add(e: React.FormEvent) {
    e.preventDefault();
    const data = await post({ name });
    if (data?.crew) choose(data.crew.id);
    setName("");
    setAdding(false);
    await refresh();
  }
  async function reset() {
    await post({ reset: crew });
    await refresh();
  }

  const stock = state?.stock;
  return (
    <section className="panel ticket" aria-label={t.crewTitle}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <label htmlFor="crew" className="display text-2xl molok:text-red">
          {t.crewTitle}
        </label>
        <select id="crew" className="field !w-auto min-w-32 flex-1 !py-1 font-bold" value={state?.crews.some((c) => c.id === crew) ? crew : "main"} onChange={(e) => choose(e.target.value)}>
          {(state?.crews ?? [{ id: "main", name: "", seen: 0 }]).map((c) => (
            <option key={c.id} value={c.id} className="classic:bg-plum">
              {c.name || t.crewDefault}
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
      {adding ? (
        <form className="mt-3 flex gap-2" onSubmit={add}>
          <input className="field min-w-0 flex-1" value={name} maxLength={24} autoFocus placeholder={t.crewNamePlaceholder} aria-label={t.crewNamePlaceholder} onChange={(e) => setName(e.target.value)} />
          <button type="submit" className="btn btn-mango" disabled={!name.trim()}>
            {t.crewAdd}
          </button>
        </form>
      ) : (
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" className="btn ghost btn-ghost sm btn-small" onClick={() => setAdding(true)}>
            {t.crewNew}
          </button>
          {state?.crews.find((c) => c.id === crew)?.seen ? (
            <ConfirmButton className="btn ghost btn-ghost sm btn-small" sure={t.crewResetConfirm} onConfirm={reset}>
              {t.crewReset}
            </ConfirmButton>
          ) : (
            <button type="button" className="btn ghost btn-ghost sm btn-small" disabled>
              {t.crewReset}
            </button>
          )}
        </div>
      )}
    </section>
  );
}
