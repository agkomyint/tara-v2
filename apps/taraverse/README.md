# Taraverse

The game layer of TaraSpace: a realtime sandbox world simulation, planned for taraverse.taraspace.space.
Brought in from the `sws` project as it was; work on it has not started here.

## What it is to become

A block world MMORPG on the real Big Island: the terrain turned into blocks, where players mine, craft, build,
drive and trade, every change is kept, regions are held by groups of players, and an AI companion builds with
them on their own credit. The cars stay. The plan is in [docs/games.md](../../docs/games.md); none of it is built.

## The living world (built, a first version)

`src/sim/` is a simulation of the island's people, kept apart from Babylon so it can move to a server later:
nine towns, about 340 people with families, jobs, needs (food, rest, health), markets with prices, taxes and a
leader chosen each year, births, old age and death for good. Every body is driven by a **brain** that can be
swapped: `human` (you), `rules` (free, the default) or `model` (any OpenAI-compatible endpoint, your key, held in
the tab's memory only). Only people within 200 m get a 3D body (`bodies.ts`); everyone else is data.

You are a soul. You wake in a body; click anyone (or F) to see them, their family and what they think of you,
and **Play as** to move into them. When your body dies the soul is born again, most often into its family.
The world saves in this browser (`taraverse.world.v1`), and people remember what you did to them.

Keys: F person or market, R eat, Z sleep (time runs fast), J the world dashboard (time, population, economy,
power, history, brains), Y time speed. Gaps: one browser, no server; time stops while the game is closed; nobody
fights back and guards do nothing yet; your look does not change with the body; the model endpoint must allow
calls from a browser (CORS).

## Cameras (built, a first version)

On foot, V cycles close, wide, over the shoulder and first person (in a car V cycles the car's views); the camera
swings back behind you when you walk on without steering it, and widens a little when you run. **P** is photo mode
(`src/game/cinema/photo.ts`): the world stops, the camera flies free within 120 m, and the panel sets lens, depth of
field, light, colour filters, the time of day and a pose; Enter saves a PNG. **K** is the camera studio
(`studio.ts`): place up to nine cameras (tripod, tracking, mounted, orbit, drone; lens and handheld sway each),
saved in this browser (`taraverse.cams.v1`). 1–9 cut live, 0 is your own view, Shift+1–9 places one, an auto
director cuts between them, and **F8** records the picture and the game's sound to a video file (MP4 where the
browser can, else WebM). Gaps: no instant replay, no split screen of several cameras at once, no camera roll or
paths between points, and the HTML (cinema bars, panels) is not in recordings.

It is **not** a workspace of this repository yet, so the root install, the checks and CI leave it alone.
Babylon.js, Rapier and Vite. The scripts are in `package.json`.
The story builder (`src/game/story.ts`, `campaign.ts`, missions in `src/game/missions/`, see `_template.ts`) and
the cutscene camera (`src/game/cinema/`) are kept for writing quests and scenes; no missions are written yet.

`assets/cars/` (the car models) is not in git either: they are not final, so each machine needs its own copy.

`data/raw/` (Copernicus elevation tiles and an OpenStreetMap extract) and the files baked from it are not in git.

Before it goes public:

- The car models carry real makers' names and designs, and where they came from and under what licence is not
  recorded. Confirm the rights or replace them.
- Keep the OpenStreetMap and Copernicus credits on screen.
