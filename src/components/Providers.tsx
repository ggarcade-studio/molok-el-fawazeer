"use client";

import { createContext, useContext, useMemo } from "react";
import { useStored, writeStored } from "@/lib/storage";
import { STRINGS, type Strings } from "@/lib/strings";
import type { Bi, Lang } from "@/lib/types";

interface LangValue {
  /** The page's language: buttons, labels, everything around the questions. */
  lang: Lang;
  t: Strings;
  /** Picks the page language's side of a two-language text. */
  say: (text: Bi | null | undefined) => string;
  /**
   * The language this phone shows the questions in. Each player picks their
   * own, so one friend can read in Arabic while another reads in English.
   * It follows the page language until changed.
   */
  ql: Lang;
  setQl: (lang: Lang) => void;
  /** Picks the question language's side of a two-language text. */
  sayQ: (text: Bi | null | undefined) => string;
  /** lang and dir for an element holding question text. */
  qattrs: { lang: Lang; dir: "rtl" | "ltr" };
}

const LangContext = createContext<LangValue | null>(null);

export function Providers({ lang, children }: { lang: Lang; children: React.ReactNode }) {
  const stored = useStored("qlang");
  const ql: Lang = stored === "ar" || stored === "en" ? stored : lang;
  const value = useMemo<LangValue>(
    () => ({
      lang,
      t: STRINGS[lang],
      say: (text) => (text ? text[lang] : ""),
      ql,
      setQl: (next) => writeStored("qlang", next),
      sayQ: (text) => (text ? text[ql] : ""),
      qattrs: { lang: ql, dir: ql === "ar" ? "rtl" : "ltr" },
    }),
    [lang, ql],
  );
  return <LangContext.Provider value={value}>{children}</LangContext.Provider>;
}

/** The current language and its text. */
export function useLang(): LangValue {
  const value = useContext(LangContext);
  if (!value) throw new Error("useLang needs <Providers>");
  return value;
}
