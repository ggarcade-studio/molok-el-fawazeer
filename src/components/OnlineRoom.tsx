"use client";

// An online room: everyone on their own phone, the server keeping the clock,
// the buzzer order and the answers. This screen is the name form, the lobby,
// the game and the final standings, driven by the room's live feed.

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { drop } from "@/lib/http";
import { useAboveKeyboard } from "@/lib/keyboard";
import { play } from "@/lib/sound";
import { readStored, writeStored } from "@/lib/storage";
import { forgetRoom } from "@/lib/recap";
import { fill, FORMAT_TEXT } from "@/lib/strings";
import { categoryOf, MAX_PLAYERS, type Answer, type GameSettings, type RoomView } from "@/lib/types";
import { BluffVote, fooledBy, LieBox } from "./Bluff";
import { Board } from "./Board";
import { Dock } from "./Dock";
import { guessesOf, Interlude, picksOf, PlayerStrip, stampFor, useStandings } from "./GameParts";
import { Close } from "./Icons";
import { Avatar, Confetti, ConfirmButton, FloatingReactions, NextIn, ReactionButton, Standings, teamColor, useTeamName, useWakeLock } from "./Parts";
import { shareLinkFor } from "@/lib/share";
import { HelpBar, type HelpTool } from "./HelpBar";
import { useLang } from "./Providers";
import { SettingsForm, SettingsSummary } from "./SettingsForm";
import { ThemeChoices } from "./ThemeSwitch";
import { Invite, useShareLink } from "./ShareQr";
import { QuestionLangPicker, QuestionLangToggle, SoundToggle, TopBar } from "./TopBar";
import { Recap } from "./Recap";
import { useRoom, type Seat } from "./useRoom";

type Status = "checking" | "missing" | "full" | "name" | "live" | "gone";
type Send = (type: string, extra?: Record<string, unknown>) => void;

function readSeat(code: string): Seat | null {
  try {
    const seat = JSON.parse(readStored(`room:${code}`) ?? "null");
    return seat?.pid && seat?.token ? seat : null;
  } catch {
    return null;
  }
}

export function OnlineRoom({ code }: { code: string }) {
  const { lang, t, ql } = useLang();
  const router = useRouter();
  const [status, setStatus] = useState<Status>("checking");
  const [seat, setSeat] = useState<Seat | null>(null);
  const [name, setName] = useState("");
  const [joining, setJoining] = useState(false);
  const [nameError, setNameError] = useState(false);

  const { view, setView, offset, lost, floating, send } = useRoom(code, seat, {
    onGone: () => {
      writeStored(`room:${code}`, null);
      setSeat(null);
      setStatus("gone");
    },
    onRefused: (reason) => {
      writeStored(`room:${code}`, null);
      setSeat(null);
      setStatus(reason === "not-found" ? "missing" : "name");
    },
  });

  useWakeLock(status === "live");

  // A bluff round is played in the language most of the room reads, so the room is told what this phone shows.
  const told = view?.yours.lang;
  useEffect(() => {
    if (told && told !== ql) void send("lang", { lang: ql });
  }, [told, ql, send]);

  // The home page offers a way back into this room for as long as you have a seat in it.
  useEffect(() => {
    if (status === "live") writeStored("lastroom", JSON.stringify({ code, at: Date.now() }));
    else if (status === "missing" || status === "gone") forgetRoom(code);
  }, [status, code]);

  // First visit: is there a seat saved for this room, and does the room exist?
  useEffect(() => {
    let cancelled = false;
    const saved = readSeat(code);
    (async () => {
      if (saved) {
        if (!cancelled) {
          setSeat(saved);
          setStatus("live");
        }
        return;
      }
      try {
        const res = await fetch(`/api/rooms/${code}`);
        if (cancelled || res.status === 404) {
          drop(res);
          if (!cancelled) setStatus("missing");
          return;
        }
        const info = await res.json();
        setName(readStored("name") ?? "");
        setStatus(info.full ? "full" : "name");
      } catch {
        if (!cancelled) setStatus("missing");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [code]);

  async function join(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return setNameError(true);
    setJoining(true);
    setNameError(false);
    try {
      const res = await fetch(`/api/rooms/${code}/join`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      });
      const data = await res.json();
      if (res.status === 404) return setStatus("missing");
      if (res.status === 409) return setStatus("full");
      if (!res.ok) return setNameError(true);
      writeStored("name", name.trim());
      writeStored(`room:${code}`, JSON.stringify(data));
      setSeat(data);
      setStatus("live");
    } catch {
      setNameError(true);
    } finally {
      setJoining(false);
    }
  }

  async function leave() {
    await send("leave");
    writeStored(`room:${code}`, null);
    forgetRoom(code);
    router.push(`/${lang}`);
  }

  // ---------- before you are seated ----------
  if (status !== "live" || !view) {
    const message = status === "missing" ? t.roomMissing : status === "full" ? t.roomFull : status === "gone" ? t.roomGone : null;
    return (
      <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col px-4 pb-10">
        <TopBar />
        {status === "name" ? (
          <form onSubmit={join} className="mt-10 flex flex-col gap-3">
            <h1 className="display text-5xl molok:text-gold classic:text-mango">{t.nameTitle}</h1>
            <p className="molok:font-semibold molok:text-on-table classic:opacity-80">{fill(t.nameHint, { code })}</p>
            <input
              className="field mt-2 text-lg"
              value={name}
              maxLength={16}
              autoFocus
              autoComplete="nickname"
              placeholder={t.namePlaceholder}
              aria-label={t.namePlaceholder}
              aria-invalid={nameError}
              onChange={(e) => setName(e.target.value)}
            />
            {nameError && (
              <p className="panel classic:font-semibold molok:!py-2 molok:font-bold molok:text-red-dk classic:text-tomato" role="alert">
                {t.badName}
              </p>
            )}
            <button type="submit" className="btn primary btn-mango big btn-big mt-2" disabled={joining}>
              {joining ? t.joining : t.joinRoom}
            </button>
          </form>
        ) : message ? (
          <div className="mt-16 flex flex-col items-start gap-5">
            <p className="display text-3xl leading-snug">{message}</p>
            <Link href={`/${lang}`} className="btn primary btn-mango">
              {t.home}
            </Link>
          </div>
        ) : (
          <p className="mt-16 text-center molok:font-semibold molok:text-table-muted classic:opacity-70" role="status">
            {lost ? t.reconnecting : t.loading}
          </p>
        )}
      </main>
    );
  }

  const banner = lost && (
    <p className="fixed inset-x-0 top-0 z-50 molok:border-b-2 classic:bg-tomato molok:border-ink molok:bg-red py-1 text-center text-sm font-bold molok:text-cream classic:text-ink" role="status">
      {t.reconnecting}
    </p>
  );

  if (view.phase === "lobby") {
    return (
      <>
        {banner}
        <Lobby view={view} code={code} send={send} leave={leave} />
      </>
    );
  }
  if (view.phase === "done") {
    return (
      <>
        {banner}
        <Finale view={view} send={send} leave={leave} />
        <FloatingReactions floating={floating} />
      </>
    );
  }
  return (
    <>
      {banner}
      <Game view={view} setView={setView} offset={offset} code={code} send={send} leave={leave} />
      <FloatingReactions floating={floating} />
    </>
  );
}

// ---------- lobby ----------

/** Where the big screen for a room opens: a path here, the published page's link in the Claude edition. */
const screenHref = (lang: string, code: string) => shareLinkFor(`/${lang}/room/${code}/screen`) ?? `/${lang}/room/${code}/screen`;

function Lobby({ view, code, send, leave }: { view: RoomView; code: string; send: Send; leave: () => void }) {
  const { lang, t } = useLang();
  const teamName = useTeamName();
  const screen = useShareLink(`/room/${code}/screen`);
  const isHost = view.you === view.hostId;
  const host = view.players.find((p) => p.id === view.hostId);
  const me = view.players.find((p) => p.id === view.you);
  const format = FORMAT_TEXT[lang][view.format];

  const player = (p: RoomView["players"][number]) => (
    <li key={p.id} className={`standing classic:flex classic:items-center classic:gap-3 classic:rounded-2xl classic:bg-plum classic:px-3 classic:py-2 ${p.id === view.you ? "standing-top" : ""} ${p.online ? "" : "opacity-50"}`} data-player={p.name}>
      <Avatar name={p.name} color={view.settings.teams && p.team >= 0 ? teamColor(p.team) : p.color} large />
      <span className="min-w-0 flex-1 truncate molok:font-extrabold classic:font-bold">{p.name}</span>
      <span className="text-xs molok:font-bold classic:font-semibold molok:text-ink-2 classic:opacity-70">{p.id === view.hostId ? t.hostBadge : p.id === view.you ? t.youBadge : p.online ? "" : t.offline}</span>
      {isHost && p.id !== view.you && (
        <button type="button" className="icon-btn h-9 w-9 flex-none" aria-label={`${t.kick} ${p.name}`} onClick={() => send("kick", { target: p.id })}>
          <Close />
        </button>
      )}
    </li>
  );

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-4xl flex-col px-4 pb-10">
      <TopBar />
      <div className="grid gap-6 md:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] md:items-start">
        <div className="flex flex-col gap-4">
          <Invite code={code} />
          <section className="panel ticket">
            <h2 className="display text-2xl">{t.screenTitle}</h2>
            <p className="mt-1 text-sm molok:font-semibold molok:text-ink-2 classic:opacity-80">{t.screenHint}</p>
            <p className="mt-2 text-sm font-bold break-all molok:text-red classic:text-mango" dir="ltr">
              {screen.link.replace(/^https?:\/\//, "")}
            </p>
            <a href={screenHref(lang, code)} target="_blank" rel="noreferrer" className="btn sm btn-royal btn-small mt-3">
              {t.screenOpen}
            </a>
          </section>
        </div>

        <div className="flex flex-col gap-6">
          <section className="panel ticket ticket-mango" data-format={view.format}>
            <h2 className="display text-3xl">{format.name}</h2>
            <p className="text-sm font-semibold">{format.hint}</p>
          </section>

          <section>
            <h2 className="display mb-2 text-xl">
              {t.playersTitle}{" "}
              <span className="molok:text-table-muted classic:opacity-60">
                {view.players.length}/{MAX_PLAYERS}
              </span>
            </h2>
            {view.settings.teams ? (
              <div className="grid gap-3 sm:grid-cols-2">
                {Array.from({ length: view.settings.teams }, (_, team) => (
                  <div
                    key={team}
                    className="panel molok:!p-2 molok:border-t-8 molok:border-t-[color:var(--team)] classic:rounded-3xl classic:p-2 classic:shadow-[inset_0_0_0_2px_var(--team)]"
                    style={{ "--team": teamColor(team) } as React.CSSProperties}
                    data-team={team}
                  >
                    <div className="mb-2 flex items-center justify-between gap-2 px-1">
                      <h3 className="display text-xl molok:flex molok:items-center molok:gap-2 molok:text-red classic:text-[color:var(--team)]">
                        <span className="hidden h-3.5 w-3.5 rounded-full bg-[var(--team)] shadow-[0_0_0_1.5px_var(--color-ink)] molok:inline-block" aria-hidden />
                        {teamName(team)}
                      </h3>
                      {me?.team !== team && (
                        <button type="button" className="btn sm btn-small" onClick={() => send("team", { team })}>
                          {t.joinTeam}
                        </button>
                      )}
                    </div>
                    <ul className="flex flex-col gap-2">{view.players.filter((p) => p.team === team).map(player)}</ul>
                  </div>
                ))}
              </div>
            ) : (
              <ul className="grid gap-2 sm:grid-cols-2">{view.players.map(player)}</ul>
            )}
            {isHost && view.settings.teams > 0 && (
              <button type="button" className="btn ghost btn-ghost sm btn-small mt-3" onClick={() => send("shuffle")}>
                {t.shuffleTeams}
              </button>
            )}
          </section>

          <QuestionLangPicker />

          {isHost ? (
            <SettingsForm value={view.settings} onChange={(patch: Partial<GameSettings>) => send("settings", patch)} stock={view.stock} />
          ) : (
            <SettingsSummary value={view.settings} stock={view.stock} />
          )}

          {isHost ? (
            <button type="button" className="btn primary btn-mango big btn-big sticky bottom-3 z-10 w-full sm:w-auto sm:self-start" disabled={view.stock.total === 0} onClick={() => send("start")}>
              {t.start}
            </button>
          ) : (
            <p className="panel classic:rounded-2xl classic:bg-plum classic:px-4 classic:py-3 molok:font-bold classic:font-semibold" role="status">
              {fill(t.waitingHost, { host: host?.name ?? "" })}
            </p>
          )}
          <button type="button" className="btn ghost btn-ghost sm btn-small self-start" onClick={leave}>
            {t.leave}
          </button>
        </div>
      </div>
    </main>
  );
}

// ---------- final standings ----------

function Finale({ view, send, leave }: { view: RoomView; send: Send; leave: () => void }) {
  const { t } = useLang();
  const { players, teams } = useStandings(view);
  const isHost = view.you === view.hostId;
  const host = view.players.find((p) => p.id === view.hostId);
  const top = teams ?? players;
  const tie = top.length > 1 && top[0].score === top[1].score;
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-xl flex-col px-4 pb-24">
      <TopBar />
      <Confetti />
      <h1 className="display mt-6 mb-5 text-center text-5xl molok:text-gold classic:text-mango">{tie ? t.tie : fill(teams ? t.winnerTeam : t.winner, { name: top[0]?.name ?? "" })}</h1>
      {teams && (
        <div className="mb-5">
          <Standings rows={teams} />
        </div>
      )}
      <Standings rows={players} highlight={view.you} compact={Boolean(teams)} />
      <Recap code={view.code} />
      <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:justify-center">
        {isHost ? (
          <>
            <button type="button" className="btn primary btn-mango big btn-big" onClick={() => send("start")}>
              {t.anotherGame}
            </button>
            <button type="button" className="btn btn-royal" onClick={() => send("lobby")}>
              {t.backToLobby}
            </button>
          </>
        ) : (
          <p className="panel classic:rounded-2xl classic:bg-plum classic:px-4 classic:py-3 text-center molok:font-bold classic:font-semibold" role="status">
            {fill(t.waitingHostAgain, { host: host?.name ?? "" })}
          </p>
        )}
        <button type="button" className="btn ghost btn-ghost" onClick={leave}>
          {t.leave}
        </button>
      </div>
      <ReactionButton send={send} corner />
    </main>
  );
}

// ---------- a game in play ----------

function Game({ view, setView, offset, code, send, leave }: { view: RoomView; setView: (next: RoomView) => void; offset: number; code: string; send: Send; leave: () => void }) {
  const { lang, t, say, ql } = useLang();
  const [armed, setArmed] = useState<string | null>(null); // the question the joker is switched on for
  const [menu, setMenu] = useState(false);
  const [reported, setReported] = useState<string | null>(null); // the question the host has reported

  const q = view.q;
  const me = view.players.find((p) => p.id === view.you);
  const isHost = view.you === view.hostId;
  const asking = view.phase === "question" && q !== null;
  const writing = view.phase === "write" && q !== null;
  const revealed = view.phase === "reveal" && q !== null;
  const present = view.players.filter((p) => p.online).length;
  const answered = view.players.filter((p) => p.answered).length;
  const area = useAboveKeyboard(writing);
  const jokerOn = Boolean(q) && armed === q?.key;
  const last = view.round === view.rounds - 1 && view.qIndex === view.perRound - 1;

  const answer = (value: Answer) => {
    if (!q || view.yours.answer !== null) return;
    play("tap");
    // Show the choice at once; the server's copy follows a moment later.
    if (q.mode === "all") setView({ ...view, yours: { ...view.yours, answer: value, armed: view.yours.armed || jokerOn } });
    send("answer", { answer: value, joker: jokerOn });
  };
  const lock = () => {
    play("double");
    send("lock", { joker: jokerOn });
  };
  const buzz = () => send("buzz", { joker: jokerOn });

  // The controls under the card.
  let dock: React.ReactNode;
  const hostBar = isHost && (
    <span className="flex gap-2">
      {revealed && q && reported !== q.key && (
        <ConfirmButton
          className="btn ghost btn-ghost sm btn-small"
          label={t.flag}
          sure={t.flagConfirm}
          onConfirm={() => {
            send("flag");
            setReported(q.key);
          }}
        >
          🚩
        </ConfirmButton>
      )}
      <button type="button" className="btn ghost btn-ghost sm btn-small" onClick={() => send("hold")}>
        {view.hold ? t.resume : t.hold}
      </button>
      <button type="button" className="btn sm btn-royal btn-small" onClick={() => send("next")}>
        {t.next}
      </button>
    </span>
  );
  const pauseRow = (
    <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-2">
      {revealed && q && reported === q.key ? (
        <p className="dock-note" role="status">
          {t.flagDone}
        </p>
      ) : (
        <NextIn at={view.nextAt - offset} last={revealed && last} held={view.hold} />
      )}
      {hostBar}
    </div>
  );

  // A tie-break is for the tied players only; the rest of the table watches.
  const watching = Boolean(view.tiebreak && !view.tiebreak.includes(view.you));
  if (writing) {
    dock = <LieBox key={q.key} view={view} send={send} />;
  } else if (q?.type === "bluff" && (asking || revealed)) {
    dock = <BluffVote key={q.key} view={view} onAnswer={answer} footer={pauseRow} />;
  } else if (q && asking && watching) {
    dock = (
      <div className="dock">
        <p className="dock-note" role="status">
          {t.tiebreakWatch}
        </p>
      </div>
    );
  } else if (q && (asking || revealed)) {
    // A show-round prompt's judge rules on it instead of buzzing.
    const judging = q.type === "say" && asking && Boolean(view.yours.judge);
    const buzzing = q.mode === "buzz" && asking && !judging;
    const by = view.players.find((p) => p.id === view.buzz?.by);
    const teammate = Boolean(by && me && by.id !== me.id && view.settings.teams && by.team >= 0 && by.team === me.team);
    const opensAt = view.reading ? view.reading.until - offset : 0;
    const answerSpan = q.type === "tf" ? 6000 : q.type === "say" && q.kind !== "backwards" ? 15_000 : 10_000;
    dock = (
      <Dock
        key={q.key}
        q={q}
        sol={view.sol}
        mine={view.yours.answer ?? me?.answer ?? null}
        onAnswer={answer}
        locked={view.yours.locked}
        lockUntil={view.yours.lockUntil - offset}
        onLock={lock}
        buzzer={
          buzzing
            ? {
                state: view.buzz ? (view.buzz.by === view.you ? "mine" : teammate ? "team" : "theirs") : me?.out ? "out" : "open",
                name: by?.name ?? "",
                until: (view.buzz?.until ?? 0) - offset,
                span: answerSpan,
                onBuzz: buzz,
                opensAt,
              }
            : undefined
        }
        judge={
          judging && view.yours.judge
            ? { key: view.yours.judge.key, speaker: by?.name ?? null, until: (view.buzz?.until ?? 0) - offset, span: answerSpan, onRule: (right) => send("rule", { verdict: right }) }
            : undefined
        }
        picks={revealed ? picksOf(view) : undefined}
        guesses={revealed ? guessesOf(view) : undefined}
        peek={asking ? view.yours.peek : null}
        footer={pauseRow}
      />
    );
  } else if (view.phase === "pick" && view.pick?.by === view.you) {
    dock = (
      <div className="dock">
        {view.pick.choices.map((cat) => (
          <button key={cat} type="button" className="btn big btn-big w-full" data-cat={cat} onClick={() => send("pick", { cat })}>
            <span aria-hidden>{categoryOf(cat)?.icon}</span>
            {say(categoryOf(cat))}
          </button>
        ))}
      </div>
    );
  } else if (view.phase === "wager") {
    const max = view.yours.maxBet;
    const half = Math.round(max / 20) * 10;
    const amounts = [...new Set([0, half, max])];
    dock = (
      <div className="dock">
        {view.yours.bet === null ? (
          <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(${amounts.length}, minmax(0, 1fr))` }}>
            {amounts.map((amount, i) => (
              <button
                key={amount}
                type="button"
                className={`btn big btn-big flex-col !gap-0 ${i === amounts.length - 1 ? "primary btn-mango" : i === 0 ? "ghost btn-royal" : ""}`}
                data-bet={amount}
                onClick={() => {
                  play("double");
                  send("bet", { amount });
                }}
              >
                <span dir="ltr">{amount}</span>
                {amount === 0 && <span className="font-sans text-xs font-bold">{t.betNothing}</span>}
              </button>
            ))}
          </div>
        ) : (
          <>
            <p className="display text-center text-3xl molok:text-gold classic:text-mango">{fill(t.betPlaced, { n: view.yours.bet })}</p>
            <p className="dock-note">{t.betWaiting}</p>
          </>
        )}
      </div>
    );
  } else {
    dock = <div className="dock">{view.phase === "pick" ? null : pauseRow}</div>;
  }

  // The line above the controls: the joker, who has answered, or what you just won.
  let status: React.ReactNode = null;
  if (revealed && me) {
    status = (
      <p className="display animate-pop text-2xl" aria-live="polite" data-mine>
        <span className={me.delta > 0 ? "pill cash molok:!text-lg classic:text-mint" : me.delta < 0 ? "pill red molok:!text-lg classic:text-tomato" : "molok:text-table-muted classic:opacity-70"} dir="ltr">
          {me.delta > 0 ? `+${me.delta}` : me.delta < 0 ? me.delta : me.correct === null && q?.mode === "all" ? t.noAnswer : ""}
        </span>
        {me.streak > 1 && q?.type !== "bluff" && <span className="ms-3 font-sans text-base font-semibold molok:text-table-muted classic:opacity-80">{fill(t.inARow, { n: me.streak })}</span>}
        {fooledBy(view) > 0 && (
          <span className="ms-3 font-sans text-base font-bold molok:text-gold classic:text-mango" data-fooled={fooledBy(view)}>
            🤥 {fill(t.bluffFooled, { n: fooledBy(view) })}
          </span>
        )}
      </p>
    );
  } else if (asking && q?.type === "bluff") {
    status = view.yours.answer !== null && (
      <p className="min-w-0 text-sm font-semibold" role="status">
        {t.waitingOthers} <span className="molok:text-table-muted classic:opacity-70">{fill(t.answeredCount, { n: answered, total: present })}</span>
      </p>
    );
  } else if (asking && q) {
    const acted = view.yours.answer !== null || view.yours.locked || view.buzz?.by === view.you || me?.out;
    const mineBuzz = view.buzz?.by === view.you;
    const judgingThis = q.type === "say" && view.judge === view.you;
    // Still able to answer this question: on the buzzer, once it is yours.
    const answering = !watching && view.yours.answer === null && (q.mode === "all" ? q.type !== "who" || view.yours.locked : mineBuzz);
    const hasChoices = Boolean(q.options) || q.type === "tf";
    const tools: HelpTool[] = [];
    if (view.settings.joker && !q.wager && !judgingThis) {
      tools.push({
        key: "double",
        left: view.yours.jokers,
        ready: !acted && !watching && (view.yours.jokers > 0 || jokerOn),
        on: jokerOn || view.yours.armed,
        use: () => {
          setArmed(jokerOn ? null : q.key);
          play("double");
        },
      });
    }
    if (view.settings.fifty && q.options && !view.tiebreak) {
      tools.push({
        key: "fifty",
        left: view.yours.fifty,
        ready: answering && view.yours.fifty > 0 && view.yours.cut.length === 0,
        on: view.yours.cut.length > 0,
        use: () => {
          play("double");
          send("fifty");
        },
      });
    }
    if (view.settings.time && !judgingThis) {
      tools.push({
        key: "time",
        left: view.yours.extra,
        ready: answering && view.yours.extra > 0 && view.yours.extraUntil === 0,
        on: view.yours.extraUntil > 0,
        use: () => {
          play("double");
          send("time");
        },
      });
    }
    if (view.settings.peek && q.mode === "all" && hasChoices && !view.tiebreak) {
      tools.push({
        key: "peek",
        left: view.yours.peeks,
        ready: answering && view.yours.peeks > 0 && !view.yours.peek,
        on: Boolean(view.yours.peek),
        use: () => {
          play("double");
          send("peek");
        },
      });
    }
    // The help tools while there is something to use them on; then who is still answering.
    if (!acted || tools.some((tool) => tool.ready)) {
      status = <HelpBar tools={tools} />;
    } else if (acted) {
      status = (
        <p className="min-w-0 text-sm font-semibold" role="status">
          {view.yours.armed && <span className="me-2 font-bold molok:text-gold classic:text-mango">{t.jokerOn}</span>}
          {q.mode === "all" && (
            <>
              {t.waitingOthers} <span className="molok:text-table-muted classic:opacity-70">{fill(t.answeredCount, { n: answered, total: present })}</span>
            </>
          )}
        </p>
      );
    }
  }

  // In a buzzer question the card says how it ended.
  let cardBanner: string | null = null;
  if (view.tiebreak && (asking || revealed)) {
    cardBanner = fill(t.tiebreak, { names: view.players.filter((p) => view.tiebreak!.includes(p.id)).map((p) => p.name).join(" · ") });
  } else if (asking && q?.type === "say" && view.judge && view.judge !== view.you) {
    cardBanner = fill(t.judgedBy, { name: view.players.find((p) => p.id === view.judge)?.name ?? "" });
  } else if (revealed && q?.mode === "buzz") {
    const winner = view.players.find((p) => p.correct === true);
    cardBanner = winner ? `👑 ${winner.name}` : t.nobody;
  } else if (asking && q?.mode === "all" && q.type !== "bluff" && view.format === "buzz") {
    cardBanner = t.everyone;
  }

  return (
    <main
      className="mx-auto flex h-dvh w-full max-w-3xl flex-col gap-2 p-2 sm:p-3"
      data-typing={area !== null}
      style={area ? { height: area.height, translate: `0 ${area.top}px` } : undefined}
    >
      <header className="flex items-center justify-between gap-2">
        <button type="button" className="icon-btn text-xl" aria-label={t.leave} onClick={leave}>
          <Close />
        </button>
        <p className="min-w-0 truncate text-sm font-bold" data-progress>
          {fill(t.roundOf, { r: view.round + 1, n: view.rounds })}
          {q && <span className="molok:text-table-muted classic:opacity-70"> · {fill(t.questionOf, { i: view.qIndex + 1, n: view.perRound })}</span>}
        </p>
        <div className="flex items-center gap-2">
          {/* The room code: tap it for the QR code, the big-screen link and the host's controls. */}
          <button type="button" className="codechip c-btn btn-ghost btn-small c-display classic:tracking-widest" dir="ltr" aria-label={`${t.invite} ${code}`} onClick={() => setMenu(true)}>
            {code}
          </button>
          <QuestionLangToggle />
          <SoundToggle />
        </div>
      </header>

      {menu && (
        <div className="scrim classic:fixed classic:inset-0 classic:z-50 classic:grid classic:place-items-center classic:overflow-y-auto classic:bg-ink/85 classic:p-4" role="dialog" aria-modal="true" aria-label={t.invite} onClick={() => setMenu(false)}>
          <div className="flex w-full max-w-sm flex-col gap-3" onClick={(e) => e.stopPropagation()}>
            <Invite code={code} />
            <div className="flex flex-wrap items-center justify-center gap-3" data-theme-menu>
              <span className="font-bold">{t.themeTitle}</span>
              <ThemeChoices />
            </div>
            <a href={screenHref(lang, code)} target="_blank" rel="noreferrer" className="btn btn-royal">
              {t.screenOpen}
            </a>
            {isHost && (
              <ConfirmButton
                className="btn ghost btn-ghost"
                sure={t.stopConfirm}
                onConfirm={() => {
                  send("stop");
                  setMenu(false);
                }}
              >
                {t.stop}
              </ConfirmButton>
            )}
            <button type="button" className="btn big btn-big" autoFocus onClick={() => setMenu(false)}>
              {t.close}
            </button>
          </div>
        </div>
      )}

      {!area && <PlayerStrip view={view} />}

      <div className="min-h-0 flex-1">
        {q && (asking || writing || revealed) ? (
          <Board
            key={q.key}
            q={q}
            sol={view.sol}
            clock={asking || writing ? { deadline: Math.max(view.deadline, view.yours.extraUntil) - offset, span: view.span, frozen: Boolean(view.buzz) } : null}
            reading={asking && view.reading ? { from: view.reading.from - offset, until: view.reading.until - offset } : null}
            stamp={stampFor(view)}
            banner={cardBanner}
            answerBelow={view.bluff?.lang === ql}
          />
        ) : (
          <Interlude view={view} offset={offset} />
        )}
      </div>

      <footer className="flex flex-col gap-1 pb-1.5">
        {!area && (
          <div className="flex min-h-11 items-center justify-between gap-3">
            <div className="min-w-0">{status}</div>
            <ReactionButton send={send} />
          </div>
        )}
        {dock}
      </footer>
    </main>
  );
}
