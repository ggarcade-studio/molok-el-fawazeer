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

All share these fields: `id` (`<pack name>-<number>`, for example `a-film-1-014`), `cat` (a category id from `src/data/categories.json`), `d`, `type`, `src`, and an optional `note` (one line shown at the reveal: a fun fact, or what is actually true).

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
| `pic` | Name what is in a photo or flag | Built by `npm run questions:pictures` from Wikidata; not written by hand. The `w-flags` category holds only these |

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

## Adding a pack

1. Copy `questions/packs/starter.json` to a new file named after its category, for example `a-film-3.json`. Ids start with the file name.
2. Write the questions.
3. `npm run questions:check -- questions/packs/a-film-3.json` until it is clean.
4. `npm run questions:verify -- questions/packs/a-film-3.json` until every question passes or is removed.
5. `npm run questions:build`, then `npm test` (the library tests read the built file).

A new category is one more line in `src/data/categories.json`.

## Packs still to write

Each category has one pack so far. A second pack on a different theme avoids repeating the first:

| Pack | Theme |
|---|---|
| `a-football-2` | Egypt's national team, the Africa Cup of Nations, Arab players abroad, Arab national teams |
| `a-film-2` | Egyptian cinema from the 1990s to today, the comedies, cinema from other Arab countries |
| `a-tv-2` | Stage plays, TV shows, cartoons, Ramadan fawazeer, Syrian and Gulf series |
| `a-music-2` | The 1980s to today: Amr Diab, Mohamed Mounir, Nancy Ajram, Kadim Al Sahir, mahraganat |
| `a-food-2` | The cuisines of the Levant, the Gulf and the Maghreb |
| `a-history-2` | Islamic and modern Egyptian and Arab history: Muhammad Ali, the Suez Canal, 1919, 1952, 1973 |
| `a-geo-2` | The Arab world: capitals, rivers, landmarks, currencies |
| `a-proverbs-2` | Classical Arabic sayings, idioms, where Egyptian words come from |
| `a-life-2` | Arab literature and language, Nobel winners, universities and institutions |
| `w-football-2` | Clubs and leagues, the Champions League, the Ballon d'Or, famous transfers |
| `w-sport-2` | Basketball, Formula One, boxing and martial arts, cricket, golf |
| `w-film-2` | Franchises and animation: Marvel, Star Wars, Harry Potter, Disney, Pixar, James Bond |
| `w-tv-2` | Cartoons, anime, game shows and reality TV |
| `w-music-2` | Instruments, genres, musicals, film music |
| `w-games-2` | Board and card games, chess, the internet, phones |
| `w-science-2` | Medicine, the weather, maths, famous experiments |
| `w-history-2` | The twentieth century in detail |
| `w-geo-2` | Rivers, mountains, seas, deserts and landmarks |
| `w-general-2` | Literature, art, mythology, world brands |
