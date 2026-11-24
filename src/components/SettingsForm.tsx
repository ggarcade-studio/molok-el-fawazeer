"use client";

import { fill, LENGTH_TEXT, MIX_TEXT, TYPE_TEXT } from "@/lib/strings";
import { CATEGORIES, LENGTH_IDS, LENGTHS, MIX_IDS, QTYPES, SECOND_CHOICES, TEAM_CHOICES, type GameSettings, type QType } from "@/lib/types";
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
  const types = local ? QTYPES.filter((type) => type !== "num") : QTYPES;

  const toggleCat = (id: string) => {
    const cats = value.cats.includes(id) ? value.cats.filter((c) => c !== id) : [...value.cats, id];
    // Picking every topic is the same as picking none.
    onChange({ cats: cats.length === CATEGORIES.length ? [] : cats });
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
    { key: "joker", name: t.twistJoker, hint: t.twistJokerHint },
    { key: "pick", name: t.twistPick, hint: t.twistPickHint },
    { key: "wager", name: t.twistWager, hint: t.twistWagerHint },
  ] as const;

  return (
    <div className="flex flex-col gap-6">
      {!local && (
        <fieldset disabled={disabled}>
          <legend className="display mb-2 text-xl">{t.teamsTitle}</legend>
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={t.teamsTitle}>
            {TEAM_CHOICES.map((n) => (
              <button key={n} type="button" role="radio" aria-checked={value.teams === n} className="chip" onClick={() => onChange({ teams: n })}>
                {n === 0 ? t.teamsNone : fill(t.teamsN, { n })}
              </button>
            ))}
          </div>
        </fieldset>
      )}

      {!local && (
        <fieldset disabled={disabled}>
          <legend className="display mb-2 text-xl">{t.lengthTitle}</legend>
          <div className="grid gap-2 sm:grid-cols-3" role="radiogroup" aria-label={t.lengthTitle}>
            {LENGTH_IDS.map((id) => {
              const length = LENGTHS[id];
              return (
                <button key={id} type="button" role="radio" aria-checked={value.length === id} className="choice" onClick={() => onChange({ length: id })}>
                  <span className="display block text-2xl">{LENGTH_TEXT[lang][id]}</span>
                  <span className="block text-xs opacity-80">{fill(t.lengthHint, { rounds: length.rounds, n: length.rounds * length.per, m: length.minutes })}</span>
                </button>
              );
            })}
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
        <div className="flex flex-wrap gap-2">
          {CATEGORIES.map((cat) => (
            <button key={cat.id} type="button" className="chip !min-h-9 !px-3 !text-sm" aria-pressed={value.cats.includes(cat.id)} data-cat={cat.id} onClick={() => toggleCat(cat.id)}>
              <span className="me-1.5" aria-hidden>
                {cat.icon}
              </span>
              {say(cat)}
            </button>
          ))}
        </div>
      </fieldset>

      <fieldset disabled={disabled}>
        <legend className="display mb-2 text-xl">{t.mixTitle}</legend>
        <div className="grid gap-2 sm:grid-cols-3" role="radiogroup" aria-label={t.mixTitle}>
          {MIX_IDS.map((id) => (
            <button key={id} type="button" role="radio" aria-checked={value.mix === id} className="choice" onClick={() => onChange({ mix: id })}>
              <span className="display block text-2xl">{MIX_TEXT[lang][id].name}</span>
              <span className="block text-xs opacity-80">{MIX_TEXT[lang][id].hint}</span>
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
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={t.secondsTitle}>
            {SECOND_CHOICES.map((n) => (
              <button key={n} type="button" role="radio" aria-checked={value.seconds === n} className="chip" onClick={() => onChange({ seconds: n })}>
                {fill(t.secondsValue, { n })}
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
                  <span className="block text-xs opacity-75">{twist.hint}</span>
                </span>
                <span className="switch-knob" aria-hidden />
              </button>
            ))}
          </div>
        </fieldset>
      )}

      {stock && (
        <p className={`rounded-2xl px-4 py-3 text-sm font-semibold ${stock.total === 0 ? "bg-tomato text-ink" : "bg-plum"}`} role="status" data-stock={`${stock.fresh}/${stock.total}`}>
          {stock.total === 0 ? t.stockNone : fill(t.stockLine, { fresh: stock.fresh.toLocaleString("en-US"), total: stock.total.toLocaleString("en-US") })}
          {stock.total > 0 && stock.fresh === 0 && <span className="block opacity-80">{t.stockDry}</span>}
        </p>
      )}
    </div>
  );
}
