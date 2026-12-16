"use client";

// The help tools a player has in an online game: the double, the 50:50, extra
// time and a peek. They sit together in one row above the answers, always in
// the same order, each with how many are left. One that cannot be used on this
// question is greyed out, and one in play (the double switched on, a 50:50 or
// a peek used, extra time running) is lit up.

import { fill } from "@/lib/strings";
import { useLang } from "./Providers";

export type HelpKey = "double" | "fifty" | "time" | "peek";

export interface HelpTool {
  key: HelpKey;
  left: number;
  /** It can be used (or, for the double, switched off) right now. */
  ready: boolean;
  /** In play on this question. */
  on: boolean;
  use: () => void;
}

/** What each tool shows on its button: short enough for four in a row on a phone. The lobby shows the same. */
export const HELP_FACE: Record<HelpKey, string> = { double: "×2", fifty: "50:50", time: "+10", peek: "👀" };
const FACE = HELP_FACE;

export function HelpBar({ tools }: { tools: HelpTool[] }) {
  const { t } = useLang();
  const name: Record<HelpKey, string> = { double: `${t.joker} ×2`, fifty: t.fifty, time: t.twistTime, peek: t.twistPeek };
  const short: Record<HelpKey, string> = { double: t.joker, fifty: "", time: t.twistTime, peek: t.twistPeek };
  const hint: Record<HelpKey, string> = { double: t.jokerHint, fifty: t.twistFiftyHint, time: t.twistTimeHint, peek: t.twistPeekHint };
  if (!tools.length) return null;
  return (
    <div className="helpbar" role="group" aria-label={t.helpTitle}>
      {tools.map((tool) => (
        <button
          key={tool.key}
          type="button"
          className="help"
          data-help={tool.key}
          data-left={tool.left}
          aria-pressed={tool.on}
          aria-label={`${name[tool.key]} · ${fill(t.jokersLeft, { n: tool.left })}`}
          title={hint[tool.key]}
          disabled={!tool.ready}
          onClick={tool.use}
        >
          <span className="help-face" dir="ltr">
            {FACE[tool.key]}
          </span>
          {short[tool.key] && <span className="help-name">{short[tool.key]}</span>}
          <span className="help-left" aria-hidden>
            {tool.left}
          </span>
        </button>
      ))}
    </div>
  );
}
