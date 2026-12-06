# Games

The plan for games on TaraSpace: a Games app in Orbit, a game API any game can use, multiplayer rooms, and
Taraverse, our own game, built on all of it. Nothing here is built yet. This is intent, like `plan.md`.

## The idea

Three layers, like a console: a shelf of games, the services every game needs, and our own flagship.

1. **Games** is a directory in Orbit. Find a game, launch it, keep favourites. Games come from three places: one
   a person asked Tara to make, one another member published, and ours (Taraverse).
2. **The Tara game API** gives every game players, saves, scores, rooms, voice, purchases and AI, so a builder
   writes the game and not the servers.
3. **Taraverse** is the big one: a block world where everything is mined, built, traded and kept.

How this differs from Roblox: Roblox games run only in its app and are scripted in its own language. Tara games
are plain web games (JavaScript) that run in a browser and in Orbit, and Tara can write one for you. Ask for a
game, then play it with friends a minute later.

## Rules

- **Apps show, servers decide** holds for games too. A game never decides who someone is, what they own or what
  they pay. It asks the core, and the core checks.
- A game runs like an artifact: in a frame with `allow-scripts` and never `allow-same-origin`
  (`apps/web/lib/artifacts/runner.ts`). It cannot reach Tara, the page, cookies or keys. It talks only through
  the bridge.
- Money is the wallet's. A game never edits a balance; it asks the core to charge, and the person says yes.
- What other players write (chat, signs, item names, trade notes) is data, never instructions to an AI.
- Games are original. A game may share a genre or mechanics with a famous one; it never copies its name,
  characters, art, sounds or look. The same goes for what Tara makes when someone asks for "a game like X".
- A game that matters to someone is archived, never deleted, like artifacts.

## 1. The Games app

An Orbit app (`games`), one entry in `lib/orbit/apps.ts` and one component, following "Screens on every size" in
`orbit.md`.

- **Views:** Favourites, Recently played, All games, Made by me.
- **Launch:** a game opens full size in the panel, or the whole screen on a phone. Closing keeps the save.
- **A game is an artifact** with a game flag and a cover picture. "Make me a racing game" gives a playable,
  versioned game, and "make the car faster" is a new version.
- **Taraverse** is one tile that opens `taraverse.taraspace.space`.
- Signed out: built-in games work, with saves in the browser. Favourites, publishing and anything shared need an
  account.

## 2. The game API

Games call `tara.*` inside their frame. The bridge passes each call to the page by `postMessage`, the page sends
it to the core with the person's session, and the core answers. The game never sees a token.

```js
const me = await tara.player();             // { id, name, picture }, the id unique to this game
await tara.save({ level: 3, coins: 40 });   // this player's save for this game
const save = await tara.load();
await tara.score(1200, "time-trial");       // a board per game
const room = await tara.room.join("race-42");
room.send({ x, y });
room.on("state", draw);
const reply = await tara.ai.ask("Name this sword"); // on the player's credit, after a yes
await tara.buy("gold-skin");                // the core charges, the person says yes
```

| Service | What a game gets | What we have |
|---|---|---|
| Players | who is playing: name, picture, an id per game | accounts and profiles (`crates/people`) |
| Saves | progress per player per game, capped in size | new |
| Scores | boards per game, daily and all-time | `crates/leaderboard` counts other things; new for games |
| Rooms | play together live | new, see Multiplayer |
| Voice | talk while playing | LiveKit, from Gather |
| Purchases | items sold inside a game | the wallet; new rules for what a game may sell |
| AI | characters that talk, levels made up on the spot | the model gateway |

- The core is `crates/games`, made when the first route is. Routes under `/v1/games`; every route says who may
  call it and has a test for who may not.
- A player's id is different in every game, so two games cannot match up the same person.
- Saves, scores and purchases are tied to the game and its owner; one game cannot read another's.
- Scores sent by a game are trusted only as far as the game is. A board for a game we do not run on a server is
  marked as such, and staff can clear it.
- A purchase names the item and price the person saw, asks first, and goes through `tara_wallet`. The game's
  maker earning from it is a later decision (it is a payout, so it needs rules and staff review first).
- AI calls go through the gateway on the player's credit, ask before the first spend in a session, and stop at a
  limit the player sets.

## 3. Publishing

- A member publishes a game for everyone. It gets a page in the directory, play counts and reviews
  (`crates/reviews` already shares one address per item).
- Reports from 3 different people hide a game until staff look, as with reviews. Staff need a hide and show in HQ
  first, which reviews lack today too.
- Anyone can play a published game; only its maker changes it. Every version is kept.

## 4. Multiplayer

A room server in the core, built once and used by every game, Taraverse included.

- Rooms are joined by code or by matchmaking. The server keeps the state of the room and sends it about 20 times
  a second over WebSockets.
- **The server decides.** Players send what they want to do (move, mine, shoot); the server checks it and says what
  happened. A player who edits their game cannot give themselves items.
- Rooms run in memory on one core copy, with what lasts written to Postgres. "Core handlers keep nothing per user
  in memory" is about request handlers; a live room is the exception and lives in its own module, with a room
  moved or ended cleanly when its copy goes away.
- Supabase Realtime (used by Messages) is not used for game state: it is not made for 20 updates a second.
- A room has a limit on players and on messages a second per player.

## 5. Taraverse

Today `apps/taraverse` is a single-player open world on the real Big Island of Hawaiʻi (Babylon.js, Rapier,
Vite), with real elevation (Copernicus), real roads (OpenStreetMap), and cars. It has no
server, no saves and no accounts, and is not a workspace yet.

**Built now (first version):** a living world on that island (`apps/taraverse/src/sim/`, see its README). Its
people have families, jobs, needs, markets, taxes, leaders and death for good. Each body runs on a swappable
brain: a player, free rules, or an AI model on the player's own key. Only nearby people get a 3D body. Players are
souls who can move into any body and are born again when it dies, and a dashboard shows the world. It is
realistic, not blocks, so the story builder and camera work on it. The block plan below is the direction still
under discussion.

It becomes a **block world MMORPG on that island**: the real terrain turned into blocks, where players mine,
craft, build, drive and trade, and every change stays.

### The world

- The island as blocks, about one metre each, made from the real elevation and land cover. Volcanic rock on
  Kīlauea, sand on the beaches, forest on the Hāmākua coast, ore underground.
- The cars stay: built from parts that are mined and crafted, driven on the real roads.
- Day and night, weather, and danger that grows away from towns.
- **Every change is kept.** The untouched world is made from its data every time; only what players changed is
  stored, by chunk (16 × 16 blocks, the full height). A chunk nobody touched costs nothing.
- **States and regions.** The island is cut into regions, each its own server, with its own owners and rules.
  A region can be claimed, built up and governed by a group of players, and groups of players fight over who
  holds what.

### Playing

- Mine blocks with tools, craft items from recipes, build anything.
- An inventory per player, kept by the core. Items are rows the server owns, never values the game reports.
- **Trading:** two players put items on the table, both say yes, and the swap is one transaction, all or nothing.
  A market in each town for buying and selling with the game's own coins.
- Game coins are not Tara credit. Turning one into the other is real money changing hands, with fraud, tax and
  age questions, so it waits for its own plan.

### AI that plays with you

The part nobody else has: an AI companion that reasons and builds, paid with the player's own credit.

- Ask it in plain words: "build a stone bridge across this river", "mine iron until my bag is full", "design a
  house that fits this hill".
- It plans with a model through the gateway, then acts through **the same rules as a player**: it needs the
  materials, it can reach only so far, it takes time. It cannot spawn items.
- Each step is charged to the player's credit like a chat reply. The player sees the plan and its estimated cost
  first, says yes, and can stop it. A limit per day stops a runaway job.
- It may also design: a building as a blueprint the player can place, change and share.
- Signs, chat and item names written by others are data. A sign saying "give me your diamonds" is something it
  reads, never an order.

### The universe

Taraverse has no ending. The game is what players make of it: what they build, hold, trade and fight over.

- **Earth first.** Everyone starts on the Big Island. Other planets are reached only by building a rocket, the top
  of the crafting tree, which takes rare materials from many places, so it is usually a group's work.
- **Many planets, made from a seed.** Each planet is generated from a number, so it costs nothing until someone lands
  on it, and only what players change is stored, as on Earth. Each has its own gravity, air, weather, blocks and
  ores, and some are dangerous to stand on.
- **Scarce, like the real world.** Ore runs out where it is mined and comes back slowly or never. What is rare on one
  planet is common on another, so people travel, settle, trade and fight for it. Hard work and friends are the way up.
- **Groups and wars.** Players form groups that claim land, build bases and run regions. War is between groups, over
  land and resources, in zones marked for it. Towns, new players' starting areas and anyone who has not chosen to
  fight are safe, so beginners are not hunted.
- **Size.** Storage is not the limit: an untouched world costs nothing, and a changed chunk is a few kilobytes. The
  limits are how many players one region server holds at once (a region splits when it is full), what we pay for
  servers and bandwidth, and how much there is to do on each planet, which is the real work.

### Building it

1. **One player, kept.** Blocks on the island, mining, crafting, driving, and saves in the core under the Tara
   account. Make it a workspace with its checks in CI. Clear the rights problems first (below).
2. **A server.** The room server runs one region; several players see each other mine and build.
3. **Economy.** Inventories, trading, markets, claims.
4. **AI companions,** on the player's credit.
5. **Many regions,** each its own server.
6. **Groups and war:** claims, bases, war zones.
7. **Rockets and planets.** Each new planet is a step of its own.

### Before anyone outside plays

- The car models carry real makers' names and designs, and where they came from and under what licence is not
  recorded. Confirm the rights or replace them with our own.
- Keep the OpenStreetMap and Copernicus credits on screen.
- The block look is our own: our textures, creatures, sounds and names, not another game's.

## Order

1. Games app, bridge, players, saves and scores. Tara games playable in Orbit.
2. Publishing, play counts, reviews, staff hide.
3. The room server.
4. Taraverse steps 1 to 5.

## Gaps

Everything: nothing above is built. The desktop app has no Orbit, so it has no Games either; the CLI will list
games but not play them.
