---
name: ring-fun
description: Write, audit or score a RingOS Arcade game (games/*.ring) against the 95-out-of-100 fun threshold. Use whenever a RingOS game is added, changed, reviewed, or when asked whether a game is fun enough to keep in the Arcade.
---

# ring-fun

The rule: **no game stays in the Arcade below 95/100.** The rubric is `ringos/FUN.md` (read it first). The tool is
`ringos/fun/eval.mjs`. The language is `ringos/SYNTAX.md` (never invent syntax).

## Write a game
1. First line `# NAME: one sentence of what you do`, second `# FUN keys: ...` (see FUN.md).
2. Keep the one-more-go loop: A restarts after game over, best score in slot 0, and at game over
   `save(1, score)` and `save(2, load(2) + 1)`.
3. Give it a decision (risk and reward), a ramp, and feedback on every event (`beep`, `shake`, `palette`).
4. Write `ringos/fun/bots/NAME.mjs`: `export default (pic, frame, helpers) => heldBitmask`. It may read only the
   picture (`helpers.find(pic, colour)` returns pixels of a palette colour). If a bot cannot beat the masher by 3x,
   the game has no skill in it: redesign, do not weaken the bot rule.

## Score a game
```
cd ringos && cargo build -p ringweb --release --target wasm32-unknown-unknown
node fun/eval.mjs NAME        # all games when no name is given
```
Then fill in the 60 reviewed points from the code, citing lines. Be strict: a missing row is 0. Report the
table, the total, and the failing rows. Below 95, or any row under 80%: fix and re-run, or remove the game.

## After a change
`cargo test -p ringcc -p ringvm` (compiles every game), rebuild the wasm and copy it to
`apps/web/public/arcade/ringweb.wasm` (a prebuilt file, never built in CI), then commit both.
