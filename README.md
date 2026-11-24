# ملوك الفوازير

A trivia night for up to 10 friends, each on their own phone. Arabic (Egyptian colloquial) and English, a library of LIBRARY_COUNT source-checked questions in 19 categories, and the game remembers what your crew has already been asked.

![A question on a phone](demo/4-question.jpg)

## What makes it different

- **A library, not a quiz.** LIBRARY_COUNT questions and growing: Egyptian and Arab football, films, series, music, food, history, geography, proverbs and everyday culture, next to world football and sport, film, TV, music, games and tech, science, history, geography and general knowledge. Every question is written in both languages.
- **No repeats.** The server remembers which questions each crew has seen, on disk, across game nights. A question only returns when everything that fits your choices has been asked, oldest first. The home page shows how many are still new.
- **Checked against a source.** Each question names a Wikipedia article and the words that prove it; a script reads the article and passes the question only if they are there. The article, its revision and the matching sentence are recorded in `questions/checked/`. Picture questions are confirmed against Wikidata.
- **Nine ways of asking.** Four choices, true or false, picture rounds (the photo starts zoomed in or blurred and clears with the clock), "who am I?" with clues that appear one at a time for fewer points, closest number wins, put four things in order, odd one out, complete the proverb or title, and titles spelled in emoji.
- **Two formats, chosen before the room is made.** *Everyone answers*: the question shows on every phone and everyone answers against the clock. *Buzzer*: first to buzz gets the choices; a wrong answer costs 50 and opens the question to the others.
- **Rounds with a topic.** Five questions a round on one category, easy to hard. Quick (3 rounds), standard (5) or long (7) games; the host picks the categories, the difficulty and which ways of asking are in play.
- **Twists, each with a switch.** Speed and streak bonuses; a double to play twice per game (×2 if right, minus 100 if wrong); whoever is last picks the next round's topic; and a secret bet on the last question.
- **Teams or everyone for themselves.** Two to four teams, picked in the lobby. When everyone answers a team earns its members' average, so uneven teams stay fair; on the buzzer one member answers for the team.
- **A big screen if you have one.** Open the room's screen link on a TV or laptop: the invite in the lobby, then each question, who buzzed, the answer and the standings. It is optional; phones show everything too.
- **One phone works too.** Pass it around: everyone gets a question of their own.
- **Online rooms without accounts.** A four-letter code, a QR code and a link. Late arrivals can join mid-game, a refresh puts you back in your seat, and the host can pause, skip ahead, remove players or end the game.
- **The server keeps the secrets.** The right answer never reaches a browser before the reveal: options stay hidden until they are yours to pick from, clues arrive one at a time, and photos are served under random addresses so a file name cannot give them away. The server runs the clock, the buzzer order and the scoring.
- **A wrong question can be pulled on the spot.** The host's flag button at the reveal removes the question from play for good.
- **Game feel.** A rubber stamp for the verdict (صح! or غلط!), synthesized sound effects with a mute button, confetti for the winner, and live reactions that float up on everyone's screen.
- **Made for phones.** The whole game fits one screen with nothing to scroll, and the answer controls are always in the same place at the bottom.

## Run it

```bash
npm install
npm run dev
```

Open <http://localhost:3000>. The page picks Arabic or English from your browser, and the switch in the corner changes it.

For a real game night, use the production build. It is faster and it is what the hosting notes below assume:

```bash
npm run party
```

### Play with friends

Online rooms live in the memory of the one server process, so any setup with a single long-running Node server works:

- **Same Wi-Fi.** Run `npm run party` and create a room. The lobby shows a QR code and a link with your computer's network address (for example `http://192.168.1.20:3000/room/ABCD`) for phones on the same network.
- **Friends somewhere else.** Run `npm run party`, then open a tunnel to port 3000, for example `cloudflared tunnel --url http://localhost:3000` or `ngrok http 3000`. Open the game through the tunnel's address and share the room link from the lobby.
- **Always on.** Deploy to a host that keeps one Node process running (Railway, Render, Fly.io, a VPS) with `npm run build` and `npm start`.

Serverless hosting that spreads requests over several instances (Vercel's default) will not keep a room together as it stands.

What the server remembers between nights lives in the `data/` folder: `data/crews/` (what each crew has seen), `data/flagged.json` (reported questions) and `data/photos/` (photos it has already fetched). Keep that folder when you move or redeploy the game; delete it to start fresh.

## Project layout

| Path | What it is |
|---|---|
| `questions/packs/` | The questions, one JSON file per pack. `questions/README.md` explains how to write and add them |
| `questions/checked/` | Where each question was checked: article, revision, date and the matching sentence |
| `scripts/check-packs.mjs`, `verify-sources.mjs`, `build-library.mjs` | Check the shape of the packs, check their facts against Wikipedia, and gather what passed |
| `scripts/build-pictures.mjs` | Builds the picture questions from `scripts/data/topics.json` and Wikidata |
| `scripts/wiki.mjs`, `drop-questions.mjs` | Look inside an article as the checker sees it; remove questions by id |
| `src/data/library.json` | The result: every question in the game. Generated, but committed so the game runs without fetching |
| `src/data/categories.json` | The 19 categories |
| `src/lib/types.ts` | Shared types and game constants (formats, lengths, difficulty mixes) |
| `src/lib/engine.ts` | The rules as pure functions: laying out a question, judging, scoring, choosing what to ask |
| `src/lib/strings.ts` | Every piece of text in Arabic and English |
| `src/lib/server/rooms.ts` | Online rooms: players, teams, the round loop, the clock, the buzzer, what each player may see |
| `src/lib/server/crews.ts`, `flags.ts`, `images.ts`, `library.ts` | What crews have seen, reported questions, the photo cache, and loading the library |
| `src/app/api/` | The room API (create, join, act, live feed, big screen), crews, photos, and dealing for one-phone games |
| `src/app/[lang]/` | The pages: home, a room, its big screen, and one phone |
| `src/components/Board.tsx`, `Dock.tsx` | The question card (all nine types and the reveal) and the answer controls under it |
| `src/components/OnlineRoom.tsx`, `ScreenRoom.tsx`, `LocalGame.tsx`, `Home.tsx` | The screens built around them |
| `src/proxy.ts` | Sends a link without a language (such as a shared room link) to `/ar` or `/en` |
| `tests/unit/` | Tests for the rules, the room server, crews, the text and the library |
| `tests/e2e/run.mjs` | Tests that build the game and play every format in a real browser |
| `dev/bot.mjs`, `dev/shots.mjs` | Bot players for trying rooms by hand; the script that takes the screenshots |
| `demo/` | Screenshots |

## Build and test

```bash
npm run typecheck
npm run lint
npm test
npm run test:e2e
```

`npm test` runs the unit tests: scoring, choosing questions without repeats, the room server for both formats from joining to the final standings (with the clock faked, so a whole game takes milliseconds), teams, the category pick, the final bet, crews remembered through a restart, the text in both languages, and the library itself: every question in both languages, exactly one right answer, a source, and a check record that matches the pack as it is written now.

`npm run test:e2e` builds the game, starts it on a spare port and plays it in the Edge or Chrome already on your computer: the API (including that no answer reaches a browser before the reveal, for every kind of question), the pages in both languages, both formats between two browsers, every question type on a small phone, teams, the big screen and the one-phone game. Add `-- --no-build` to reuse the last build, or a word such as `-- buzzer` to run only the tests with that word in their name. A failing test leaves a screenshot in `tests/e2e/failures/`.

To try an online room by hand, create a room in the browser, then send bots into it:

```bash
npm run bots -- ABCD 4
```

The bots join room `ABCD` and play whatever it asks: they answer, buzz, bet, pick topics and sometimes react.

## The questions

```bash
npm run questions:check     # the shape: both languages, lengths, answers, a source
npm run questions:verify    # the facts: reads each source article and looks for the evidence
npm run questions:build     # gathers everything that passed into src/data/library.json
```

To add questions, add or edit a pack in `questions/packs/` and run those three. `questions/README.md` has the rules for a good question, every field, and how evidence works; `questions/packs/starter.json` has one worked example of each type.

Wikipedia limits anonymous scripts to about 10 requests a minute, so the scripts fetch up to 40 articles per request, one request at a time, and keep every article in `scripts/.cache`. It allows a faster pace to scripts that say who runs them:

```bash
WIKI_CONTACT="you@example.com" npm run questions:verify
```

`npm run questions:pictures` rebuilds the picture questions. A topic becomes one only if Wikidata confirms what it is (a footballer, a singer, a city, a landmark, a dish) and that the photo is the image it holds for that subject. Wrong answers are the same kind of thing, the same gender for people, from the same part of the world and about as well known. Photos are loaded from Wikimedia Commons by the server and cached in `data/photos/`.

A question reported during a game (the host's flag button at the reveal) is listed in `data/flagged.json` and not asked again. `node scripts/drop-questions.mjs --flagged` takes the reported ones out of their packs.

**What the checks do and do not prove.** The source check is mechanical: it proves the answer and the words that tie it to the question appear together in the article, in the revision recorded. It does not prove a question is unambiguous or well pitched. Writers reviewed their own packs against the matched sentences, and questions they were unsure of were dropped, but nobody other than their writer has read every question. Expect to flag a few in the first nights.

## Next steps

- **More packs.** Each category has one pack of about 40 written questions; a second pack per category with a different theme (the list is in `questions/README.md`) would double the written library. Picture questions could also cover flags and club crests.
- **Reversed words and "name a song with this word".** Two formats from Egyptian game shows that need a judge rather than a right answer; they would suit a quizmaster mode.
- **Online play on serverless hosting.** Move the room store in `src/lib/server/rooms.ts` and the crew files to a shared database such as Redis.

## Screenshots

| | |
|---|---|
| ![Home](demo/1-home.jpg) | ![The reveal](demo/5-reveal.jpg) |
| ![Lobby](demo/3-lobby.jpg) | ![Who am I?](demo/6-who-am-i.jpg) |
| ![Put in order](demo/7-order.jpg) | ![Closest number](demo/8-closest-number.jpg) |
| ![Complete the proverb](demo/9-proverb.jpg) | ![A picture round](demo/11-picture.jpg) |
| ![The buzzer](demo/12-buzzer.jpg) | ![Someone buzzed](demo/13-someone-buzzed.jpg) |
| ![Final standings](demo/16-standings.jpg) | ![Emoji](demo/10-emoji.jpg) |

![The big screen](demo/15-big-screen-question.jpg)

![Home on a laptop](demo/2-home-desktop.jpg)
