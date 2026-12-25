# The question library

Every question in ملوك الفوازير lives in a pack: one JSON file in `questions/packs/`. Adding questions means adding or editing a pack and running three commands:

```bash
npm run questions:check     # the shape: both languages, lengths, answers, a source
npm run questions:verify    # the facts: reads each source article and looks for the evidence
npm run questions:build     # gathers everything that passed into src/data/library.json
```

Only questions that pass both checks get into the game. `questions/checked/<pack>.json` records where each one was checked: the article, its revision number, the date, and the sentence that matched. Edit a question and it has to pass again.

`questions/packs/starter.json` has one worked example of every type. Copy the shape from there.

## What a good question is

- **True, and only one answer is true.** We play with friends who will argue. If a second answer could be defended, rewrite the question or drop it. "Which of these…" is safer than "What is the…" when the world has several candidates.
- **Something people can know.** Mostly easy and medium. A hard question should make the table say "آه صح!" at the reveal, not "who would know that?". Nothing obscure for its own sake.
- **Stable.** No "current", "latest", "so far", "richest", "most followed". Records and counts change; prefer facts with a date attached ("Who won the 2010 World Cup?").
- **Ours.** Write your own wording. Do not copy questions from quiz shows, apps or sites. Facts are free; wording is not.
- **Short.** It must be read on a phone in a few seconds. Limits: question 150 characters, answer option 42, note 150, clue 120, item to put in order 38.
- **Friendly.** No politics as opinion, no religious dispute, nothing cruel about a real person.

### Difficulty (`d`)

| `d` | Means | Test |
|---|---|---|
| 1 | Easy | Most people at the table know it or can work it out |
| 2 | Medium | Half the table knows, or it takes a moment of thought |
| 3 | Hard | One or two people know; the answer is still something everyone has heard of |

Aim for about 45% easy, 40% medium, 15% hard in a pack.

### Language

Every question is written twice: `ar` in Egyptian colloquial Arabic (عامية مصرية), `en` in plain English.

- Arabic should sound like a friend hosting a game night: «مين اللي…؟», «أنهي…؟», «كام…؟», «إيه…؟». Not formal فصحى, not heavy slang.
- Keep Arabic free of gendered address («اختار» is fine as a neutral imperative; avoid «إنتَ/إنتِ»).
- Names of people, films and places in Arabic follow Arabic Wikipedia's spelling. Foreign titles that Egyptians know by their English name can stay in English inside the Arabic text (for example PlayStation, Game of Thrones).
- The English is a real translation, not a transliteration. Explain what a non-Egyptian player would need ("the Egyptian dish koshary").
- Proverbs and wordplay are translated literally into English and the question says it is a proverb.

## The types

All share these fields: `id` (`<pack name>-<number>`, for example `a-film-1-014`), `cat` (a category id from `src/data/categories.json`), `d`, `type`, `src`, and an optional `note` (one line shown at the reveal: a fun fact, or what is actually true). Questions made from one table share a `set`, and a round never asks two of a set.

| `type` | What players do | Fields |
|---|---|---|
| `mc` | Pick one of four | `q`, `a` (right answer), `x` (three wrong answers) |
| `tf` | True or false | `q` (a statement), `a` (`true`/`false`); a false statement needs a `note` with the truth |
| `num` | Type a number, closest wins | `q`, `a` (a whole number), optional `unit` |
| `order` | Put four things in order | `q` (says which direction), `items`: four of `{ar, en, v}` already in the right order; `v` is the value shown at the reveal ("1972") |
| `odd` | Find the odd one out | `q`, `a` (the odd one), `x` (the three that belong), `why` |
| `who` | "Who am I?", clues appear one at a time for fewer points | `clues` (four, hardest first, in the first person), `a`, `x` |
| `fill` | Complete the proverb, title or line | `q` with the gap written `___`, `a`, `x` |
| `emoji` | Work out a title from emoji | `emoji`, `q`, `a`, `x` |
| `pic` | Name what is in a photo or flag | Built from Wikidata, not written by hand: `npm run questions:pictures` (faces, cities, landmarks, dishes, flags) and `npm run questions:photos` (people, animals, paintings, places, food, cars, logos, countries on a map and more, from the list in `scripts/data/photos.txt`; look at every new photo, and put the title of a bad one in `photos-no.txt`). The `w-flags` category holds only these |

Notes on each:

- **Wrong answers (`x`)** must be the same kind of thing as the right one and believable: for a footballer, three other footballers of the same era. No joke options, no "all of the above", and none that is also correct.
- **`tf`**: about half true, half false. A false statement should be false in an interesting way, not by changing a digit.
- **`num`**: pick numbers people can estimate and enjoy arguing about: a height, a year, a count, a distance. A question whose answer is a year has no `unit`.
- **`order`**: values must be clearly apart (years at least two apart). Say the direction in the question: "oldest first", "من الأقدم للأحدث". Write each `v` in digits ("1998", "4,806"): it is shown on Arabic screens too. A few common units and dates are translated for Arabic readers (BC, AD, c., months, m, km², kg, g), but digits alone are safest.
- **`odd`**: three share one clear property and the fourth clearly does not. `why` states the property.
- **`who`**: the subject can be a person, a place, a club, a film, an animal or a thing. The first clue should stump most people; the last should give it away. The three wrong answers appear only after a player commits, so make them close.
- **`fill`**: proverbs, film and song titles, famous sayings. For songs use the title only (titles are often the opening words); we do not quote lyrics beyond that.
- **`emoji`**: two to five emoji that spell out a film, series, song or saying. It has to be gettable.

## The source (`src`)

One to four entries, each: `{ "wiki": "en", "title": "Cairo Tower", "ev": ["187 m", "free-standing"] }`.

- `wiki`: `en` or `ar` (Wikipedia), `arz` (Egyptian Arabic Wikipedia), `enq` or `arq` (Wikiquote; Egyptian proverbs are at `arq` / `أمثال مصرية`).
- `title`: the article's exact title. Redirects are followed.
- `ev`: two to five short pieces of text that the article contains **close together** (within about 500 characters). They must include **the answer as the article writes it** (the name, the number, the year) and the words that tie it to the question. `["Egypt", "film"]` proves nothing; `["1972", "Francis Ford Coppola"]` in the article on The Godfather does.
- Matching ignores capitals, punctuation, accents, tashkeel and thousands separators, so `187 m`, `187 M` and `1,063` vs `1063` all match. It does not translate: evidence for an `ar` article is in Arabic, for an `en` article in English.
- Use several entries when a question rests on several facts (each item of an `order` question, both sides of an `odd` one). The same article may be cited twice with different evidence.
- A `note` states facts too. Whatever it says must be in a cited article.
- If you cannot find a source that states the fact, the question is left out. Do not weaken the evidence to make it pass.

### Finding the wording

```bash
node scripts/wiki.mjs "en:Cairo Tower"                    # the start of the article, as the checker sees it
node scripts/wiki.mjs "en:Cairo Tower" height 187         # where those words appear, and whether they are close together
node scripts/wiki.mjs "en:Adel Emam" "ar:عادل إمام"         # several articles in one request
```

Wikipedia allows anonymous scripts about 10 requests a minute, so the scripts make one request at a time (every running script shares one queue), fetch up to 40 articles per request, and keep every article in `scripts/.cache`. An article that is already cached costs nothing to look at again. So: name all your sources first, run `npm run questions:verify -- questions/packs/<pack>.json` once to fetch them in one or two requests, then use `scripts/wiki.mjs` on the cached articles to fix whatever failed.

## Writing a draft

`scripts/draft-pack.mjs` turns short text into a pack and finds the evidence by itself, so nobody has to write the JSON by hand:

```
== mc 1
q: أنهي حيوان أسرع على الأرض؟ | Which land animal is the fastest?
a: الفهد الصياد | Cheetah
x: الأسد | Lion ; الغزال | Gazelle ; الحصان | Horse
n: بيوصل لأكتر من 90 كم في الساعة. | It can pass 90 km/h.
s: Cheetah | fastest land animal

== order 2
q: رتب الكواكب من الأصغر للأكبر | Put these planets in order, smallest first
i: عطارد | Mercury | 4,879 km | Mercury (planet)
...three more i: lines

== asks
1 | أنهي حيوان أسرع على الأرض؟ | Which land animal is the fastest? | الفهد الصياد / Cheetah | الأسد / Lion ; الغزال / Gazelle ; الحصان / Horse | Cheetah | fastest, speed

== odds
k: odd-animal
g: bird | من الطيور | a bird | bird
g: fish | من الأسماك | a fish | fish
bird | البطريق | The penguin | Penguin
fish | السلمون | Salmon
```

Every text is `Arabic | English`; the number after the type is the difficulty; `s:` names the article (`ar:عادل إمام` for the Arabic one) and, after it, words the article itself uses. The top of the script lists the lines every type takes, and the blocks that make a question from one line each: `asks`, `fills`, `tfs`, `nums` and `emojis` for questions written by hand, and `table`, `ranks` ("put these in order") and `odds` ("which of these is not…") for lists of facts. A row of a list whose fact the library already asks about, in any words, is left out by itself. `--brief` prints only what needs a look.

```bash
node scripts/draft-pack.mjs drafts/w-animals-1.txt     # the file name starts with the category
```

It writes the questions that pass to `questions/packs/`, prints the sentence it matched for each (read it: a match proves the words are there, not that the fact is right), says what to fix in the others, and warns `repeat?` when the library already asks something like it.

`w-riddles` is the one category whose questions are their own source: `p: how it is worked out | (12 + 8) / 2`. The sum is optional, and when it is there it has to come out at the answer.

## Adding a pack

1. Copy `questions/packs/starter.json` to a new file named after its category, for example `a-film-3.json`. Ids start with the file name.
2. Write the questions.
3. `npm run questions:check -- questions/packs/a-film-3.json` until it is clean.
4. `npm run questions:verify -- questions/packs/a-film-3.json` until every question passes or is removed.
5. `npm run questions:build`, then `npm test` (the library tests read the built file).

A new category is one more line in `src/data/categories.json`.
