# ملوك الفوازير

A trivia night for up to 10 friends, each on their own phone. Arabic (Egyptian colloquial) and English, a library of 10,171 source-checked questions in 33 categories, and the game remembers what your crew has already been asked.

![A question on a phone](demo/4-question.jpg)

## What makes it different

- **A library, not a quiz.** 10,171 questions and growing: Egyptian and Arab football, films, series, music, food, history, ancient Egypt, Ramadan, geography, proverbs and everyday culture, next to world football and sport, film, TV, cartoons and anime, music, games and tech, animals, science, space, the human body, food, brands, cars, books and art, myths, words and languages, history, geography, the flags of the world, general knowledge, and riddles worthy of the name فوازير. Every question is written in both languages.
- **Questions in your language.** Each phone shows the questions in Arabic or English, whichever its player picks in the lobby, and one tap on the ع / EN button in the game switches it mid-question. One friend can read in Arabic while another reads the same question in English.
- **No repeats.** The server remembers which questions your crew has seen, on disk, across game nights. A question only returns when everything that fits your choices has been asked, oldest first. The home page shows how many are still new.
- **Your crew is yours.** Every phone starts with a crew of its own, known only by a random code: no list shows it, and strangers' games never use up your new questions. The code opens the same crew on another phone, so whoever hosts tonight carries on from last time.
- **Checked against a source.** Each question names a Wikipedia article and the words that prove it; a script reads the article and passes the question only if they are there. The article, its revision and the matching sentence are recorded in `questions/checked/`. Picture questions are confirmed against Wikidata.
- **Nine ways of asking.** Four choices, true or false, picture rounds (a face, a city, a landmark, a dish or a flag that starts zoomed in on one spot, a different one each time, and pulls out with the clock), "who am I?" with clues that appear one at a time for fewer points, closest number wins, put four things in order, odd one out, complete the proverb or title, and titles spelled in emoji.
- **Two formats, chosen before the room is made.** *Everyone answers*: the question shows on every phone and everyone answers against the clock. *Buzzer*: the question appears a word at a time and the buzzer opens after the last word, so nobody buzzes before reading it; first to buzz gets the choices (with teams, the whole team sees them and the one who buzzed answers); a wrong answer costs 50 and opens the question to the others.
- **Rounds with a topic.** Five questions a round on one category, easy to hard. Games of 10 to 100 questions (two to twenty rounds). From 60 questions there is a break at half-time that waits for the host, and from 50 every help tool comes more than once; the host picks the categories (folded into six groups: a tap picks a whole group, its arrow opens it), the difficulty and which ways of asking are in play.
- **Help tools, in one bar above the answers.** Each shows how many are left, is greyed out when it cannot be used and lit while in play, and each has a switch in the lobby: a double twice per game (×2 if right, minus 100 if wrong), a 50:50 once per game that takes two wrong answers off your phone only, extra time once per game (ten more seconds of your own, or five more after you buzz), and a peek once per game (live counts of how the others who have answered so far split over the choices).
- **Twists, each with a switch.** Speed and streak bonuses; whoever is last picks the next round's topic; and a secret bet on the last question.
- **Mixed rounds.** In games of 30 questions or more, some rounds put every question on a different topic. No round asks two questions of the same shape ("which country is this brand from?"), and when the last player picks the next topic there is always an Arab one and a world one to choose from.
- **A show round.** In games of 20 questions or more, the middle round is said out loud on the buzzer (a long game has two or three of them). The players take turns to judge, one prompt each, host included: the judge sees the answer, taps right or wrong, and sits that prompt out. The prompts are a well-known name written backwards (built from names in the library, so there is a definite answer), a song to sing with a given word, or three things to name. On one phone, every fifth turn is one of these and the table judges. Inspired by the formats of Egyptian game shows.
- **A bluff round.** In games of 20 questions or more, one round (more in a long game) has three questions with no choices: everyone types a false answer that sounds real, then all of them go up with the real one among them. Finding it is worth 100, and each rival who falls for yours is worth 50. Every answer is in one language, the one most phones in the room show, and written the same way, so spelling does not give the real one away; typing the real answer by accident sends you back for another. Online rooms only.
- **No shared crowns.** A tie for first place at the end is played off with one "closest number" question between the tied players.
- **Teams or everyone for themselves.** Two to four teams, picked in the lobby. When everyone answers a team earns its members' average, so uneven teams stay fair; on the buzzer one member answers for the team.
- **A big screen if you have one.** Open the room's screen link on a TV or laptop: the invite in the lobby, then each question, who buzzed, the answer and the standings. It is optional; phones show everything too.
- **Easy to come back to.** Close the tab or lose the battery and the home page offers the way back to your room, in the same seat with the same score. After the last question, the final screen lists everything that was asked, what you said and the right answer. On a laptop, 1 to 4 answer, Space buzzes, and digits and Enter send a number.
- **One phone works too, two ways.** *Pass the phone*: everyone gets questions of their own, 10 to 40 each. *One judge* (10 to 100 questions for the table): the judge holds the phone and reads each question out (the answer stays hidden until they want to check it), everyone else answers out loud, and the judge taps who got it right; the judge does not score.
- **Online rooms without accounts.** A four-letter code, a QR code and a link. Late arrivals can join mid-game, a refresh puts you back in your seat, and the host can pause, skip ahead, remove players or end the game.
- **The server keeps the secrets.** The right answer never reaches a browser before the reveal: options stay hidden until they are yours to pick from, clues arrive one at a time, and photos are served under random addresses so a file name cannot give them away. The server runs the clock, the buzzer order and the scoring.
- **A wrong question can be pulled on the spot.** The host's flag button at the reveal removes the question for that crew, for good. Other crews are still asked it: anyone can host, so one report never takes a question away from everyone.
- **Game feel.** A rubber stamp for the verdict (صح! or غلط!), synthesized sound effects and a short vibration for a buzz or a verdict (one mute button for both), confetti for the winner, and live reactions that float up on everyone's screen.
- **Made for phones.** The whole game fits one screen with nothing to scroll, and the answer controls are always in the same place at the bottom. The screen stays on during a game, and the game can be added to the home screen to open full screen like an app.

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
- **On claude.ai.** No server at all: the game as a page on claude.ai. See [Play it on claude.ai](#play-it-on-claudeai).
- **Always on.** Put it on a server: see [Put it on a server](#put-it-on-a-server), or on Cloudflare's free plan: see [On Cloudflare](#on-cloudflare).

What the server remembers between nights lives in the `data/` folder: `data/crews/` (what each crew has seen, and the questions it reported), `data/flagged.json` (questions you have taken out of play for everyone, by hand) and `data/photos/` (photos it has already fetched). Keep that folder when you move or redeploy the game; delete it to start fresh.

## Play it on claude.ai

The same game is published as a page on claude.ai: <https://claude.ai/artifact/5LqsSJKVWKxjyZQAJWBy5u>. Nothing to run or host.

- **Who can play.** Friends need a claude.ai account and an invite from the page's Share menu (invite them by email as Editors). A public link only lets people look: they cannot join a room.
- **Playing.** It plays like the server version: create a room, and the lobby's link and QR code open the page straight at that room (`…#room-ABCD`). Friends can also open the page and type the code. One-phone games work for anyone who can open the page.
- **The host's page is the server.** The room lives in the page of whoever created it, and the other phones talk to it through the page's shared documents and live room. Keep the host's page open and in front for the whole game, on a laptop or the big screen if you can; if it closes, the room ends.
- **What carries over.** The crews' memory of what they have been asked, and what they reported, are kept in the page's shared documents. The screens show a crew only to whoever has its code, but a friend with access to the page could look through those documents.
- **What is different.** The answers travel with the page, so a determined friend could dig them out; the server version keeps them secret. Learning from play is off. Picture rounds use copies of the photos packed with the page, because a claude.ai page cannot load pictures from other sites.

How it works: `claude/build.mjs` bundles the same screens and the same game code (`src/lib/server/rooms.ts` and the request handlers in `src/app/api/`) into one page, swapping the parts that use files for ones that use the page's shared documents. `claude/relay.ts` carries each phone's requests and live feed to the host's page. To build and publish a new version:

```bash
MOLOK_CONTACT=<your web page or email> npm run photos:fetch   # once, and after adding picture questions
npm run claude:build -- --share https://claude.ai/artifact/5LqsSJKVWKxjyZQAJWBy5u
npm run claude:test
```

Then publish `claude/dist/page.html` with `library.json` and `photos/` beside it, and the `db` and `room` capabilities (room topics `rq` and `rs` open to the interact level). Publishing a new version reloads the page for everyone who has it open, so not during a game. `npm run claude:dev` serves the built page on <http://localhost:3330> with a stand-in for claude.ai's shared documents and rooms, to try it in several browsers.

## Put it on a server

The game is one Node server that keeps rooms in memory and writes a little to disk, so it needs a host that runs **one long-lived instance with a persistent folder**. That rules out serverless hosting that spreads requests over several instances (Vercel's default): a room would not stay together.

**With Docker** (any VPS, or a host that builds from a Dockerfile, such as Railway, Render or Fly.io):

```bash
docker compose up -d --build
```

or by hand:

```bash
docker build -t molok-el-fawazeer .
docker run -d -p 3000:3000 -v fawazeer-data:/data -e MOLOK_PASSWORD=something --restart unless-stopped molok-el-fawazeer
```

The image runs Next's standalone server on port 3000 (`PORT` changes it) and keeps what the game remembers in the `/data` volume. On a hosting platform, attach a persistent volume at `/data` and keep the service to one instance. `/api/health` answers `{"ok":true}` for health checks.

**Without Docker** (a VPS with Node 24):

```bash
npm ci
npm run build
MOLOK_PASSWORD=something PORT=3000 npm start
```

Keep it running with a process manager such as `pm2` or a systemd service, and keep the `data/` folder between deploys.

**HTTPS.** Phones are happiest on https, and the share sheet and clipboard buttons need it. Put a reverse proxy in front. With [Caddy](https://caddyserver.com), which fetches the certificate itself, the whole configuration is:

```
trivia.example.com {
    reverse_proxy localhost:3000
}
```

The live feed is a long-lived server-sent-events stream; Caddy passes it through as it is. With nginx, turn off buffering for `/api/rooms/` (`proxy_buffering off;`) and raise `proxy_read_timeout` to an hour.

**A password.** Anyone who has the address can play. On a public server set `MOLOK_PASSWORD`: every browser then asks for it once (any user name, that password) before showing anything. A room link sent to a friend asks for it too. `/api/health` stays open so the host can check on the server.

| Setting | What it does |
|---|---|
| `PORT` | The port to listen on (default 3000) |
| `MOLOK_PASSWORD` | Ask for this password before anything else (default: no password) |
| `MOLOK_DATA_DIR` | Where crews and photos are kept (default `data/`, `/data` in Docker) |

## On Cloudflare

The game also runs on Cloudflare's free plan, at <https://fawazeer.molok.gg>, the same way as ملوك التريند:

```text
phone ──► https://fawazeer.molok.gg ──► Cloudflare
                                          ├─ static files (out/)      the pages; free, the Worker never runs
                                          └─ Worker                   /api, the language redirect, the room pages
                                               ├─ Room Durable Object   one per room code: the rules, the clock, the photos
                                               ├─ Deal Durable Object   one per one-phone deal: its photos
                                               └─ D1 database           crews, seen questions, reported questions, answers
```

- **Pages.** `npm run build:cloudflare` makes a static export (`MOLOK_TARGET=cloudflare`, see `next.config.ts`). It builds one room page and one big-screen page per language, `/ar/room/_` and `/ar/room/_/screen`, which the Worker serves for every code.
- **Rooms.** The same rules as the Node server and the claude.ai build: `src/lib/server/room-engine.ts`. A room is plain data, kept in its Durable Object's storage, so the object can sleep between moves while the phones stay connected (WebSockets), and one alarm runs the clock. The answers stay in the room until the reveal.
- **Photos.** When a round opens, its room fetches the round's photos from Wikimedia, two at a time, and keeps them until the room is deleted; a photo that cannot be had swaps its question for another. Phones load them from `/api/img/<code>/<key>`, under random keys, with Cloudflare's cache in front. One-phone games keep theirs in a Deal object for 6 hours. Wikimedia asks scripts to give a way to reach whoever runs them: set it as the Worker secret `MOLOK_CONTACT` (an email address or a web page).
- **What the game remembers** is in the D1 database `molok-el-fawazeer`, tables in `cloudflare/migrations/`. A question a crew reports is in `crew_flags`; a row added to `flagged` by hand takes a question out for everyone. Branch Previews use their own database, `molok-el-fawazeer-preview`.
- **Differences from the Node server.** The site is open, like the other Cloudflare games: `MOLOK_PASSWORD` is a Node-only setting. Seen questions are counted only for the chosen crew (the only count the home page shows). A long one-phone game is dealt in parts of 60 questions, so no request goes over the free plan's 10 ms of CPU.

### Try it on this computer

```bash
npm run cloudflare
```

It builds, then runs the game on Cloudflare's local runtime (`wrangler dev --local`) at <http://localhost:8794>, with rooms and a local copy of the database in `.wrangler/fawazeer-localhost`. It never signs in to Cloudflare. Photos are drawn placeholders; `-- --real-photos` fetches them from Wikimedia. `-- --no-build` reuses the last build and `-- --reset` starts from an empty database. The static export shares `.next/` with the Node build, so run `npm run build` again before `npm start`.

### Checks

```bash
npm run test:cloudflare          # the Worker, its rooms and D1, on the local runtime
npm run test:e2e -- --cloudflare # the whole end-to-end suite against the Cloudflare build
npm run check:load               # a busy day against the free plan's daily limits
npm run check:deploy             # after a deploy: the live site (FAWAZEER_BASE_URL for another address)
```

`check:load` replays a busy day: 20 rooms of 6 phones (6 of them on the buzzer), each playing 2 games of 20 questions with the default twists, plus 60 one-phone games of 20 questions. Measured on 2026-12-25 with 10,171 questions and the bluff round, with ملوك السوق's and ملوك التريند's use of the same account added:

| Per day (Free plan) | This game | All three games | Limit |
|---|---|---|---|
| Worker requests | 1,863 (1.9%) | 6,623 (6.6%) | 100,000 |
| Durable Object requests | 2,101 (2.1%) | 9,060 (9.1%) | 100,000 |
| Durable Object rows written | 8,797 (8.8%) | 16,077 (16.1%) | 100,000 |
| Durable Object duration | about 3,000 GB-s (23%) | about 3,000 GB-s (23%) | 13,000 GB-s |
| D1 rows written | 3,601 (3.6%) | 3,601 (3.6%) | 100,000 |
| D1 rows read | 716 (0.01%) | 716 (0.01%) | 5,000,000 |

Duration is the figure to watch. During a game something happens at least every 10 seconds, so a room never sleeps while it plays and is billed for the whole game, about 8 minutes, at 128 MB. It cannot be measured locally: it is worked out from the game's real timings. After the first busy night, read the real figure in the dashboard (Workers & Pages → `molok-el-fawazeer` → Metrics).

### Going live

Once, from this folder on `main`, with permission to deploy on the Cloudflare account:

```bash
npm ci
npx wrangler login
npx wrangler d1 create molok-el-fawazeer --binding DB --update-config --location eeur
npx wrangler d1 migrations apply DB --remote
npm run build:cloudflare
npx wrangler deploy
npx wrangler secret put MOLOK_CONTACT
npm run check:deploy
```

`d1 create` writes the database's id into `wrangler.jsonc`. The first deploy creates the address `fawazeer.molok.gg` (the `molok.gg` zone must not already have a `fawazeer` record) and its certificate. To deploy by hand later: `npm run build:cloudflare`, then `npx wrangler deploy`; after a change to `cloudflare/migrations/`, run `npx wrangler d1 migrations apply DB --remote` first. To go back: `npx wrangler rollback` (it cannot undo the database or cross a Durable Object migration).

### Deploying from GitHub (Workers Builds)

Workers Builds is connected to this repository: every push to `main` deploys production, and every other branch gets a Preview at a workers.dev address with its own empty rooms. Merging a pull request is a push to `main`, so a merge goes live within minutes. The build and deploy commands below must be set in the Worker's Builds settings: without the build command there is no `out/` folder to deploy, and without the migrations step a change that adds a table would reach the live site before its table.

**Previews share one database**, `molok-el-fawazeer-preview`, bound in the `previews` block of `wrangler.jsonc`: never production's. Its tables are applied with a separate config, `wrangler.preview-migrations.jsonc`, which names the same database:

```bash
npx wrangler d1 migrations apply PREVIEW_DB --remote --config wrangler.preview-migrations.jsonc
```

Settings for the Worker `molok-el-fawazeer` (Settings → Builds → Connect, repository `ggarcade-studio/molok-el-fawazeer`):

| Setting | Value |
|---|---|
| Production branch | `main` |
| Root directory | `/` |
| Build command | `npm run build:cloudflare` |
| Deploy command | `npx wrangler d1 migrations apply DB --remote && npx wrangler deploy` |
| Builds for non-production branches | on |
| Preview command | `npx wrangler d1 migrations apply PREVIEW_DB --remote --config wrangler.preview-migrations.jsonc && npx wrangler preview` |

Both commands apply new migrations before the code that needs them; a migration already applied is skipped. `MOLOK_CONTACT` stays set across deploys (`keep_vars`). Previews may not have it, in which case Wikimedia refuses their photos and picture questions are swapped for others.

## Project layout

| Path | What it is |
|---|---|
| `questions/packs/` | The questions, one JSON file per pack. `questions/README.md` explains how to write and add them |
| `questions/checked/` | Where each question was checked: article, revision, date and the matching sentence |
| `scripts/check-packs.mjs`, `verify-sources.mjs`, `build-library.mjs` | Check the shape of the packs, check their facts against Wikipedia, and gather what passed |
| `scripts/build-pictures.mjs` | Builds the picture questions from `scripts/data/topics.json` and Wikidata |
| `scripts/wiki.mjs`, `drop-questions.mjs` | Look inside an article as the checker sees it; remove questions by id |
| `src/data/library.json` | The result: every question in the game. Generated, but committed so the game runs without fetching |
| `src/data/categories.json` | The 33 categories |
| `src/lib/types.ts` | Shared types and game constants (formats, lengths, difficulty mixes) |
| `src/lib/engine.ts` | The rules as pure functions: laying out a question, judging, scoring, choosing what to ask |
| `src/lib/bluff.ts` | The bluff round's rules: which questions suit it, what counts as a made-up answer, laying the answers out |
| `src/lib/crew-id.ts` | A crew's code: making one, reading one as typed, and the cookie that keeps a phone's crews |
| `src/lib/strings.ts` | Every piece of text in Arabic and English |
| `src/lib/server/room-engine.ts` | The rules of an online room: players, teams, the round loop, the clock, the buzzer, what each player may see. Plain data, shared by the Node server, the claude.ai build and Cloudflare |
| `src/lib/server/rooms.ts` | Online rooms on the Node server: the rooms in memory, their live feeds and timers |
| `src/lib/deal.ts` | Dealing a one-phone game, in parts |
| `src/lib/server/crews.ts`, `flags.ts`, `images.ts`, `library.ts` | What crews have seen and reported, questions out of play for everyone, the photo cache, and loading the library |
| `src/app/api/` | The room API (create, join, act, live feed, big screen), crews, photos, and dealing for one-phone games |
| `src/app/[lang]/` | The pages: home, a room, its big screen, and one phone |
| `src/components/Board.tsx`, `Dock.tsx`, `Bluff.tsx` | The question card (all nine types and the reveal), the answer controls under it, and a bluff round's |
| `src/components/OnlineRoom.tsx`, `ScreenRoom.tsx`, `LocalGame.tsx`, `Home.tsx` | The screens built around them |
| `src/proxy.ts` | Asks for the site password if one is set; sends a link without a language (such as a shared room link) to `/ar` or `/en` |
| `Dockerfile`, `docker-compose.yml` | The server as a container, with its `/data` volume |
| `tests/unit/` | Tests for the rules, the room server, crews, the text and the library |
| `tests/e2e/run.mjs` | Tests that build the game and play every format in a real browser |
| `dev/bot.mjs`, `dev/shots.mjs` | Bot players for trying rooms by hand; the script that takes the screenshots |
| `claude/` | The claude.ai edition: the build, the relay between phones, stand-ins for the server's file-based modules, a local stand-in for claude.ai, and its browser tests |
| `cloudflare/`, `wrangler.jsonc`, `scripts/cloudflare.mjs` | The Cloudflare version: the Worker, the Room and Deal Durable Objects, the D1 tables, the build and the local run (see [On Cloudflare](#on-cloudflare)) |
| `tests/cloudflare/` | The Worker checks, the load replay and the after-deploy check |
| `scripts/fetch-photos.mjs` | Downloads every picture question's photo into `data/photos/`, for the claude.ai edition to pack |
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

`npm run claude:test` plays the built claude.ai edition (`npm run claude:build` first) in several browsers at once through a stand-in for claude.ai's shared documents and live rooms, with a little network latency: a friend joining by link, both formats, the buzzer, picture photos, the big screen, a friend whose phone leaves, and one-phone games.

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

`npm run questions:pictures` rebuilds the picture questions. A topic becomes one only if Wikidata confirms what it is (a footballer, a singer, a city, a landmark, a dish) and that the photo is the image it holds for that subject. Wrong answers are the same kind of thing, the same gender for people, from the same part of the world and about as well known. The same script asks Wikidata for the flag of every UN member and Palestine; wrong answers come from the same region (Arab flags against Arab flags), and near-identical flags such as Chad and Romania are never offered together. Photos are loaded from Wikimedia Commons by the server and cached in `data/photos/`. A photo starts zoomed in on one spot and pulls out with the clock; `npm run photos:spots` (after `npm run photos:fetch`) measures each photo and keeps up to five spots with something to see in `questions/spots.json`, so it never starts on a bare wall and rarely starts in the same place twice.

`npm run questions:photos` builds the other photo questions (animals, paintings, instruments, cars, sports, places) from the hand-written list in `scripts/data/photos.txt`, with the photo Wikidata holds for each; for a painting or a place, Wikidata also has to name the same painter or country. `scripts/data/photos-no.txt` lists the photos that were looked at and turned down. After either, run `npm run photos:fetch`, `npm run photos:spots` and `npm run questions:build`.

`node scripts/draft-pack.mjs <draft.txt>` turns questions written as plain text into a pack and finds the evidence for each in its article (see `questions/README.md`).

A question reported during a game (the host's flag button at the reveal) is kept with the crew that reported it, and that crew is not asked it again. On your own server `node scripts/drop-questions.mjs --flagged` takes everything reported out of the packs. On Cloudflare, this lists what has been reported, the most crews first; look at each before dropping it by its id:

```bash
npx wrangler d1 execute DB --remote --command "SELECT question, COUNT(*) AS crews FROM crew_flags GROUP BY question ORDER BY crews DESC LIMIT 50"
```

**Learning from play.** The server counts how every question is answered, across all crews, in `data/stats.json`: how often it is answered right, and which option people pick. Once a question has 12 answers, it plays at the difficulty it has earned (right 70% of the time or more is easy, under 35% is hard), whatever its label says. `npm run questions:stats` lists the ones worth a second look: an option most people pick that is marked wrong (often a wrong answer key), an "easy" question few get, a "hard" one nearly everyone gets.

**What the checks do and do not prove.** The source check is mechanical: it proves the answer and the words that tie it to the question appear together in the article, in the revision recorded. It does not prove a question is unambiguous or well pitched. Every written question was also read by a separate editor beside its matched sentence (`npm run questions:review` prints the same view). About one question in twenty was dropped: ambiguous years, orders that could be argued, a clue that named its answer, an emoji that fit a wrong option too, Arabic that gave the answer away or read like formal Arabic, and facts that have changed. Where a fact was certain but its matched evidence was only a title or a category line, the evidence was replaced with a real sentence. The picture questions were spot-checked by eye, not read one by one. Expect to flag a few in the first nights.

## Next steps

- **More packs.** The themes still waiting for a second pack are listed in `questions/README.md`.

## Screenshots

| | |
|---|---|
| ![Home](demo/1-home.jpg) | ![The reveal](demo/5-reveal.jpg) |
| ![Lobby](demo/3-lobby.jpg) | ![A guest's lobby](demo/3b-lobby-guest.jpg) |
| ![Who am I?](demo/6-who-am-i.jpg) | ![Put in order](demo/7-order.jpg) |
| ![Closest number](demo/8-closest-number.jpg) | ![Emoji](demo/10-emoji.jpg) |
| ![Complete the proverb](demo/9-proverb.jpg) | ![A picture round](demo/11-picture.jpg) |
| ![The buzzer](demo/12-buzzer.jpg) | ![Someone buzzed](demo/13-someone-buzzed.jpg) |
| ![Final standings](demo/16-standings.jpg) | ![A 50:50](demo/17-fifty-fifty.jpg) |
| ![The show round, on the judge's phone](demo/18-show-round-judge.jpg) | |

![The big screen](demo/15-big-screen-question.jpg)

![Home on a laptop](demo/2-home-desktop.jpg)
