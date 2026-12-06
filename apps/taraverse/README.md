# Taraverse

The game layer of TaraSpace: a realtime sandbox world simulation, planned for taraverse.taraspace.space.
Brought in from the `sws` project as it was; work on it has not started here.

## What it is to become

A block world MMORPG on the real Big Island: the terrain turned into blocks, where players mine, craft, build,
drive and trade, every change is kept, regions are held by groups of players, and an AI companion builds with
them on their own credit. The cars stay. The plan is in [docs/games.md](../../docs/games.md); none of it is built.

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
