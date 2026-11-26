import { useEffect } from "react";
import { createRoot } from "react-dom/client";
import { Home } from "@/components/Home";
import { LocalGame } from "@/components/LocalGame";
import { OnlineRoom } from "@/components/OnlineRoom";
import { Providers } from "@/components/Providers";
import { ScreenRoom } from "@/components/ScreenRoom";
import { STRINGS } from "@/lib/strings";
import type { Question } from "@/lib/types";
import { install, tidyRooms } from "./relay";
import { placeOf, usePath } from "./router";
import { connect, runtime } from "./runtime";
import { watchCrews } from "./server/crews";
import { watchFlags } from "./server/flags";
import { setLibrary } from "./server/library";

// ملوك الفوازير as a page on claude.ai: the same screens and game code as the
// server version, with the server's work done in the page (see relay.ts).

const NOTE = {
  ar: "اللعب أونلاين بيشتغل لما الصفحة تتفتح على claude.ai. لعب الموبايل الواحد شغال هنا.",
  en: "Online rooms work when this page is opened on claude.ai. One-phone games work here.",
};

function App() {
  const place = placeOf(usePath());
  const { lang, view, code } = place;

  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === "ar" ? "rtl" : "ltr";
    document.title = STRINGS[lang].title;
  }, [lang]);

  let page: React.ReactNode;
  if (view === "party") page = <LocalGame />;
  else if (view === "room") page = <OnlineRoom key={code} code={code} />;
  else if (view === "screen") page = <ScreenRoom key={code} code={code} />;
  else page = <Home />;

  return (
    <Providers lang={lang}>
      {!runtime.db && view !== "party" && (
        <p className="mx-auto mt-3 max-w-xl rounded-xl bg-plum px-4 py-2 text-center text-sm font-bold text-milk" role="status">
          {NOTE[lang]}
        </p>
      )}
      {page}
    </Providers>
  );
}

function Failed({ lang }: { lang: "ar" | "en" }) {
  return (
    <main className="mx-auto grid min-h-dvh max-w-md place-items-center px-4 text-center">
      <p className="ticket">{lang === "ar" ? "الأسئلة ما اتحمّلتش. افتح الصفحة تاني." : "The questions did not load. Open the page again."}</p>
    </main>
  );
}

async function boot() {
  install();
  const root = createRoot(document.getElementById("root")!);
  const [library] = await Promise.all([
    fetch("library.json")
      .then((res) => (res.ok ? (res.json() as Promise<{ questions: Question[] }>) : null))
      .catch(() => null),
    connect().then(() => Promise.all([watchCrews(), watchFlags()])),
  ]);
  if (!library?.questions?.length) {
    root.render(<Failed lang={placeOf(location.hash.slice(1) ? `/${location.hash.slice(1).split("-")[0]}` : "/ar").lang} />);
    return;
  }
  setLibrary(library.questions);
  void tidyRooms();
  root.render(<App />);
}

void boot();
