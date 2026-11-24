"use client";

import { createContext, useContext, useMemo } from "react";
import { STRINGS, type Strings } from "@/lib/strings";
import type { Bi, Lang } from "@/lib/types";

interface LangValue {
  lang: Lang;
  t: Strings;
  /** Picks this language's side of a two-language text. */
  say: (text: Bi | null | undefined) => string;
}

const LangContext = createContext<LangValue | null>(null);

export function Providers({ lang, children }: { lang: Lang; children: React.ReactNode }) {
  const value = useMemo<LangValue>(() => ({ lang, t: STRINGS[lang], say: (text) => (text ? text[lang] : "") }), [lang]);
  return <LangContext.Provider value={value}>{children}</LangContext.Provider>;
}

/** The current language and its text. */
export function useLang(): LangValue {
  const value = useContext(LangContext);
  if (!value) throw new Error("useLang needs <Providers>");
  return value;
}
