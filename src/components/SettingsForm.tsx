"use client";

import { useState } from "react";
import { fill, MIX_TEXT, questionsLabel, TYPE_TEXT } from "@/lib/strings";
import { CATEGORIES, categoryOf, helpSets, MIX_IDS, minutesFor, QTYPES, QUESTION_CHOICES, SECOND_CHOICES, TEAM_CHOICES, TOPIC_GROUPS, type GameSettings, type QType, type TopicGroup } from "@/lib/types";
import { HELP_FACE } from "./HelpBar";
import { useLang } from "./Providers";

interface Props {
  value: GameSettings;
  onChange: (patch: Partial<GameSettings>) => void;
  /** Shown but locked, for players who are not the host. */
  disabled?: boolean;
  /** A one-phone game: no teams, clock or twists, and no "closest number". */
  local?: boolean;
  /** Questions that fit the choices, and how many of them the crew has not seen. */
  stock?: { total: number; fresh: number } | null;
}

export function SettingsForm({ value, onChange, disabled, local, stock }: Props) {
  const { lang, t, say } = useLang();
  const [openGroup, setOpenGroup] = useState<string | null>(null);
  const types = local ? QTYPES.filter((type) => type !== "num") : QTYPES;

  // Picking every topic is the same as picking none.
  const pickCats = (cats: string[]) => onChange({ cats: cats.length === CATEGORIES.length ? [] : cats });
  const toggleCat = (id: string) => pickCats(value.cats.includes(id) ? value.cats.filter((c) => c !== id) : [...value.cats, id]);
  const pickedIn = (group: TopicGroup) => group.cats.filter((id) => value.cats.includes(id)).length;
  /** Picks a whole group, or lets go of it when all of it was picked. */
  const toggleGroup = (group: TopicGroup) => {
    const others = value.cats.filter((id) => !group.cats.includes(id));
    pickCats(pickedIn(group) === group.cats.length ? others : [...others, ...group.cats]);
  };
  const toggleType = (type: QType) => {
    const next = value.types.includes(type) ? value.types.filter((x) => x !== type) : [...value.types, type];
    onChange({ types: next.length === types.length ? [] : next });
  };
  const groupIds = (group: "arab" | "world") => CATEGORIES.filter((c) => c.group === group).map((c) => c.id);
  const isGroup = (group: "arab" | "world") => {
    const ids = groupIds(group);
    return value.cats.length === ids.length && ids.every((id) => value.cats.includes(id));
  };

  const twists = [
    { key: "speed", name: t.twistSpeed, hint: t.twistSpeedHint },
    { key: "pick", name: t.twistPick, hint: t.twistPickHint },
    { key: "wager", name: t.twistWager, hint: t.twistWagerHint },
    { key: "show", name: t.twistShow, hint: t.twistShowHint },
    { key: "mixed", name: t.twistMixed, hint: t.twistMixedHint },
    { key: "bluff", name: t.twistBluff, hint: t.twistBluffHint },
  ] as const;
  // The help tools, each with the face it has on its button in the game.
  const helps = [
    { key: "joker", face: HELP_FACE.double, name: t.twistJoker, hint: t.twistJokerHint },
    { key: "fifty", face: HELP_FACE.fifty, name: t.twistFifty, hint: t.twistFiftyHint },
    { key: "time", face: HELP_FACE.time, name: t.twistTime, hint: t.twistTimeHint },
    { key: "peek", face: HELP_FACE.peek, name: t.twistPeek, hint: t.twistPeekHint },
  ] as const;

  return (
    <div className="flex flex-col gap-6">
      {!local && (
        <fieldset disabled={disabled}>
          <legend className="display mb-2 text-xl">{t.teamsTitle}</legend>
          <div className="seg classic:flex classic:flex-wrap molok:w-full classic:gap-2" role="radiogroup" aria-label={t.teamsTitle}>
            {TEAM_CHOICES.map((n) => (
              <button key={n} type="button" role="radio" aria-checked={value.teams === n} className="segb molok:flex-1 molok:!px-2 molok:leading-tight c-chip" onClick={() => onChange({ teams: n })}>
                {n === 0 ? t.teamsNone : fill(t.teamsN, { n })}
              </button>
            ))}
          </div>
        </fieldset>
      )}

      {!local && (
        <fieldset disabled={disabled}>
          <legend className="display mb-2 text-xl">{t.lengthTitle}</legend>
          <div className="grid grid-cols-4 gap-2" role="radiogroup" aria-label={t.lengthTitle}>
            {QUESTION_CHOICES.map((n) => (
              <button
                key={n}
                type="button"
                role="radio"
                aria-checked={value.questions === n}
                aria-label={questionsLabel(n, lang)}
                className="choice molok:!flex-col classic:!px-2 molok:!gap-0 molok:!px-1 text-center"
                onClick={() => onChange({ questions: n })}
              >
                <span className="display block text-3xl">{n}</span>
                <span className="block text-xs molok:font-bold leading-tight molok:text-ink-2 classic:opacity-80">{fill(t.lengthHint, { m: minutesFor(n) })}</span>
              </button>
            ))}
          </div>
        </fieldset>
      )}

      <fieldset disabled={disabled}>
        <legend className="display mb-2 text-xl">{t.catsTitle}</legend>
        <div className="mb-3 flex flex-wrap gap-2">
          <button type="button" className="chip" aria-pressed={value.cats.length === 0} onClick={() => onChange({ cats: [] })}>
            {t.allCats}
          </button>
          <button type="button" className="chip" aria-pressed={isGroup("arab")} onClick={() => onChange({ cats: groupIds("arab") })}>
            {t.groupArab}
          </button>
          <button type="button" className="chip" aria-pressed={isGroup("world")} onClick={() => onChange({ cats: groupIds("world") })}>
            {t.groupWorld}
          </button>
        </div>
        <p className="mb-2 text-sm text-balance molok:font-semibold molok:text-on-table classic:opacity-75">{t.groupHint}</p>
        <div className="grid gap-2 sm:grid-cols-2">
          {TOPIC_GROUPS.map((group) => {
            const picked = pickedIn(group);
            const open = openGroup === group.id;
            return (
              <div key={group.id} className={open ? "sm:col-span-2" : ""} data-topic-group={group.id}>
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    className="chip min-h-11! min-w-0 flex-1 justify-start! gap-2! text-start"
                    aria-pressed={picked === 0 ? false : picked === group.cats.length ? true : "mixed"}
                    onClick={() => toggleGroup(group)}
                  >
                    <span aria-hidden>{group.icon}</span>
                    <span className="min-w-0 flex-1 truncate">{say(group)}</span>
                    {picked > 0 && picked < group.cats.length && <span className="text-xs font-bold whitespace-nowrap">{fill(t.groupSome, { n: picked, total: group.cats.length })}</span>}
                  </button>
                  <button type="button" className="chip min-h-11! w-11 flex-none justify-center! px-0!" aria-expanded={open} aria-label={fill(t.groupOpen, { name: say(group) })} onClick={() => setOpenGroup(open ? null : group.id)}>
                    <span className={`text-xl leading-none transition-transform ${open ? "rotate-180" : ""}`} aria-hidden>
                      ▾
                    </span>
                  </button>
                </div>
                {open && (
                  <div className="mt-2 mb-1.5 flex flex-wrap gap-2 ps-2">
                    {group.cats.map((id) => (
                      <button key={id} type="button" className="chip !min-h-9 !px-3 !text-sm" aria-pressed={value.cats.includes(id)} data-cat={id} onClick={() => toggleCat(id)}>
                        <span className="me-1.5" aria-hidden>
                          {categoryOf(id)?.icon}
                        </span>
                        {say(categoryOf(id))}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </fieldset>

      <fieldset disabled={disabled}>
        <legend className="display mb-2 text-xl">{t.mixTitle}</legend>
        <div className="grid gap-2 sm:grid-cols-3" role="radiogroup" aria-label={t.mixTitle}>
          {MIX_IDS.map((id) => (
            <button key={id} type="button" role="radio" aria-checked={value.mix === id} className="choice molok:!flex-col molok:!items-start molok:!gap-0" onClick={() => onChange({ mix: id })}>
              <span className="display block text-2xl">{MIX_TEXT[lang][id].name}</span>
              <span className="block text-xs molok:font-bold molok:text-ink-2 classic:opacity-80">{MIX_TEXT[lang][id].hint}</span>
            </button>
          ))}
        </div>
      </fieldset>

      <fieldset disabled={disabled}>
        <legend className="display mb-2 text-xl">{t.typesTitle}</legend>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="chip !min-h-9 !px-3 !text-sm" aria-pressed={value.types.length === 0} onClick={() => onChange({ types: [] })}>
            {t.allTypes}
          </button>
          {types.map((type) => (
            <button key={type} type="button" className="chip !min-h-9 !px-3 !text-sm" aria-pressed={value.types.includes(type)} data-type={type} onClick={() => toggleType(type)}>
              {TYPE_TEXT[lang][type].name}
            </button>
          ))}
        </div>
      </fieldset>

      {!local && (
        <fieldset disabled={disabled}>
          <legend className="display mb-2 text-xl">{t.secondsTitle}</legend>
          <div className="seg classic:flex classic:flex-wrap classic:gap-2" role="radiogroup" aria-label={t.secondsTitle}>
            {SECOND_CHOICES.map((n) => (
              <button key={n} type="button" role="radio" aria-checked={value.seconds === n} className="segb c-chip" onClick={() => onChange({ seconds: n })}>
                {fill(t.secondsValue, { n })}
              </button>
            ))}
          </div>
        </fieldset>
      )}

      {!local && (
        <fieldset disabled={disabled}>
          <legend className="display mb-2 text-xl">{t.helpTitle}</legend>
          {helpSets(value.questions) > 1 && (
            <p className="mb-2 text-sm molok:font-bold classic:font-semibold molok:text-gold classic:text-mango" data-help-sets>
              {fill(t.helpLong, { n: helpSets(value.questions) })}
            </p>
          )}
          <div className="grid gap-2 sm:grid-cols-2">
            {helps.map((help) => (
              <button key={help.key} type="button" role="switch" aria-checked={value[help.key]} aria-label={help.name} className="switch" data-help-setting={help.key} onClick={() => onChange({ [help.key]: !value[help.key] })}>
                <span className="help-badge" dir="ltr" aria-hidden>
                  {help.face}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block font-bold">{help.name}</span>
                  <span className="block text-xs molok:font-semibold molok:text-ink-2 classic:opacity-75">{help.hint}</span>
                </span>
                <span className="switch-knob" aria-hidden />
              </button>
            ))}
          </div>
        </fieldset>
      )}

      {!local && (
        <fieldset disabled={disabled}>
          <legend className="display mb-2 text-xl">{t.twistsTitle}</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {twists.map((twist) => (
              <button key={twist.key} type="button" role="switch" aria-checked={value[twist.key]} aria-label={twist.name} className="switch" onClick={() => onChange({ [twist.key]: !value[twist.key] })}>
                <span className="min-w-0 flex-1">
                  <span className="block font-bold">{twist.name}</span>
                  <span className="block text-xs molok:font-semibold molok:text-ink-2 classic:opacity-75">{twist.hint}</span>
                </span>
                <span className="switch-knob" aria-hidden />
              </button>
            ))}
          </div>
        </fieldset>
      )}

      {stock && <StockLine stock={stock} asks={local ? 0 : value.questions} />}
    </div>
  );
}

/** How many questions fit the settings, and how many of them this crew has not seen. */
function StockLine({ stock, asks }: { stock: { total: number; fresh: number }; asks: number }) {
  const { t } = useLang();
  return (
    <p className={`panel classic:rounded-2xl classic:px-4 molok:!py-2 classic:py-3 text-sm molok:font-bold classic:font-semibold ${stock.total === 0 ? "molok:text-red-dk classic:bg-tomato classic:text-ink" : "classic:bg-plum"}`} role="status" data-stock={`${stock.fresh}/${stock.total}`}>
      {stock.total === 0 ? t.stockNone : fill(t.stockLine, { fresh: stock.fresh.toLocaleString("en-US"), total: stock.total.toLocaleString("en-US") })}
      {stock.fresh > 0 && stock.fresh < asks && <span className="block molok:text-red-dk classic:opacity-80">{t.stockShort}</span>}
      {stock.total > 0 && stock.fresh === 0 && <span className="block molok:text-red-dk classic:opacity-80">{t.stockDry}</span>}
    </p>
  );
}

/** What the host has chosen, for everyone else: a few lines instead of a form they cannot touch. */
export function SettingsSummary({ value, stock }: { value: GameSettings; stock?: { total: number; fresh: number } | null }) {
  const { lang, t, say } = useLang();
  const names = (list: string[]) => (list.length <= 3 ? list.join(lang === "ar" ? "، " : ", ") : null);
  // A whole group goes by its own name.
  const whole = TOPIC_GROUPS.filter((g) => g.cats.every((id) => value.cats.includes(id)));
  const single = value.cats.filter((id) => !whole.some((g) => g.cats.includes(id)));
  const topics = value.cats.length === 0 ? `${t.catsTitle}: ${t.allCats}` : (names([...whole.map(say), ...single.map((id) => say(categoryOf(id)))]) ?? fill(t.summaryTopics, { n: value.cats.length }));
  const kinds = value.types.length === 0 ? null : (names(value.types.map((k) => TYPE_TEXT[lang][k].name)) ?? fill(t.summaryTypes, { n: value.types.length }));
  const lines = [
    questionsLabel(value.questions, lang),
    value.teams ? fill(t.teamsN, { n: value.teams }) : t.teamsNone,
    MIX_TEXT[lang][value.mix].name,
    fill(t.secondsValue, { n: value.seconds }),
    topics,
    ...(kinds ? [kinds] : []),
  ];
  const twists = [
    [value.speed, t.twistSpeed],
    [value.pick, t.twistPick],
    [value.wager, t.twistWager],
    [value.show, t.twistShow],
    [value.mixed, t.twistMixed],
    [value.bluff, t.twistBluff],
  ] as const;
  const helps = [
    [value.joker, HELP_FACE.double, t.twistJoker, t.twistJokerHint],
    [value.fifty, HELP_FACE.fifty, t.twistFifty, t.twistFiftyHint],
    [value.time, HELP_FACE.time, t.twistTime, t.twistTimeHint],
    [value.peek, HELP_FACE.peek, t.twistPeek, t.twistPeekHint],
  ] as const;
  return (
    <section className="flex flex-col gap-3" aria-label={t.summaryTitle} data-summary>
      <h2 className="display text-xl">{t.summaryTitle}</h2>
      <ul className="flex flex-wrap gap-2">
        {lines.map((line) => (
          <li key={line} className="pill c-chip molok:!px-3 classic:!min-h-9 molok:!py-0.5 !text-sm">
            {line}
          </li>
        ))}
      </ul>
      {helps.some(([on]) => on) && (
        <>
          <h3 className="molok:font-extrabold molok:text-gold classic:font-bold">{t.helpTitle}</h3>
          <ul className="grid gap-2 sm:grid-cols-2" data-help-summary>
            {helps
              .filter(([on]) => on)
              .map(([, face, name, hint]) => (
                <li key={name} className="flex items-center gap-2 text-sm">
                  <span className="help-badge" dir="ltr" aria-hidden>
                    {face}
                  </span>
                  <span className="min-w-0">
                    <b className="block">{name}</b>
                    <span className="block text-xs molok:font-semibold molok:text-table-muted classic:opacity-75">{hint}</span>
                  </span>
                </li>
              ))}
          </ul>
        </>
      )}
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm font-semibold">
        {twists.map(([on, name]) => (
          <li key={name} className={on ? "" : "molok:text-table-muted classic:line-through molok:line-through classic:opacity-45"}>
            {on ? "✓ " : ""}
            {name}
          </li>
        ))}
      </ul>
      {stock && <StockLine stock={stock} asks={value.questions} />}
    </section>
  );
}
