"use client";

// The final screen's list of what was asked: each question, its answer and
// whether you got it, so the table can settle its arguments after the game.

import { useStored } from "@/lib/storage";
import { recapOf } from "@/lib/recap";
import { fill } from "@/lib/strings";
import { categoryOf } from "@/lib/types";
import { Check, Close } from "./Icons";
import { useLang } from "./Providers";

export function Recap({ code }: { code: string }) {
  const { t, sayQ, qattrs } = useLang();
  const items = recapOf(useStored("recap"), code);
  if (!items.length) return null;
  return (
    <details className="recap panel ticket mt-5">
      <summary className="flex cursor-pointer items-center gap-3 font-bold">
        <span className="display min-w-0 flex-1 text-2xl">{t.recapTitle}</span>
        <span data-recap-score>{fill(t.recapScore, { n: items.filter((i) => i.ok).length, total: items.length })}</span>
      </summary>
      <ol className="mt-3 flex flex-col">
        {items.map((item) => (
          <li key={item.key} className="flex gap-3 border-t-2 py-2.5 molok:border-ink/15 classic:border-milk/10" data-recap={item.ok === null ? "none" : item.ok ? "right" : "wrong"}>
            <span className="w-6 flex-none pt-0.5 text-center text-lg" aria-hidden>
              {item.ok === null ? categoryOf(item.cat)?.icon : item.ok ? <Check className="molok:text-cash-text classic:text-mint" /> : <Close className="molok:text-red classic:text-tomato" />}
            </span>
            <span className="min-w-0 flex-1" {...qattrs}>
              <span className="block text-sm font-semibold">{sayQ(item.q)}</span>
              <b className="block molok:text-cash-text classic:text-mint">{sayQ(item.a)}</b>
              {item.mine && (
                <span className="block text-sm molok:font-semibold molok:text-ink-2 classic:opacity-75">
                  {t.recapYours}: <bdi>{sayQ(item.mine)}</bdi>
                </span>
              )}
            </span>
          </li>
        ))}
      </ol>
    </details>
  );
}
