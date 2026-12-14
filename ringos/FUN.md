# Is a RingOS game fun? (the 100-point test)

A game stays in the Arcade only if it scores **95 or more out of 100**, with no category below 80% of its points.
Everything under 95 is rewritten or removed. Run `node ringos/fun/eval.mjs [game ...]` (build the wasm first, see
the `ring-fun` skill); it prints the automated 40 points and the checklist for the other 60.

Honest limit: no script can measure fun. The 40 automated points are *evidence a game is alive* (it reacts, makes
sound, can be lost, rewards skill). The 60 review points are a strict reading of the code and a play-through; a
person playing it for two minutes is the last word, and a game that scores 95 here but bores people fails.

## Automated: 40 points (`fun/eval.mjs`)

Every game starts with a header line `# FUN keys: 0 1 4` (the buttons it uses: 0 left, 1 right, 2 up, 3 down, 4 A,
5 B, 6 start) and at game over does `save(1, score)` and `save(2, load(2) + 1)` (last score, runs played).
Slot 0 stays the best score. The tool plays 2 minutes of game (7,200 frames) against bots.

| id | points | test |
|---|---|---|
| A1 Stable | 6 | idle and 6 button-mashing seeds run 7,200 frames with no error, no stuck |
| A2 Responsive | 6 | each declared key changes the picture within 6 frames (share of keys that do, x6) |
| A3 Sound | 5 | the masher triggers at least 20 beeps and 3 different pitches |
| A4 Alive | 5 | at least 6 colours on screen on average, and the picture changes on 90% of the first 300 frames while idle |
| A5 Two-way | 4 | an idle player loses at least once within 60 s, and the masher scores 3 or more at least once |
| A6 Replay | 3 | scores differ across seeds (3 or more different values) |
| A7 Restart | 1 | the masher plays at least 2 runs (a restart is one button away) |
| A8 Skill pays | 10 | a hand-made bot (`fun/bots/NAME.mjs`) reading only the picture scores at least 3x the masher's average (10), 2x (6), 1.5x (3) |

A game with no `fun/bots/NAME.mjs` gets 0 for A8 and cannot reach 95.

## Reviewed: 60 points (a person or Claude, with line evidence for each)

| id | points | question | full marks need |
|---|---|---|---|
| M1 Goal | 8 | is the goal clear within 5 seconds, with no manual? | on-screen words, one verb, one way to win/lose |
| M2 Juice | 10 | does every good or bad moment get sound, shake, flash or motion? | different feedback for hit, pickup, combo, death; palette or shake used |
| M3 Depth | 12 | is there a real decision (risk against reward), not luck alone? | a choice that pays off when done well, and a clear skill gap (A8) |
| M4 Curve | 10 | does it get harder in small steps, with no flat part and no wall? | speed or density rises with score; early seconds forgiving |
| M5 Fair | 8 | does a death feel like the player's fault? | threats telegraphed, hitboxes not larger than they look |
| M6 Loop | 6 | is "one more go" one button, with a best score to chase? | runs of 30-120 s, instant restart, best shown |
| M7 Polish | 6 | is it readable and tidy? | title or help text, no flicker, score visible, nothing off screen |

## Pass rule

`score = automated + reviewed >= 95`, **and** each of the 15 rows at 80% or more of its points. A reviewer who
gives full marks has to be able to point at the lines (or the bot numbers) that earn them; "feels fun" is not
evidence. When unsure, give less.

## Scoreboard (2026-12-14, judged by Claude, not yet playtested by a human)

Automated 40 from `node fun/eval.mjs`; reviewed 60 from reading each game. A human playing is the last word.

| Game | Auto /40 | Goal 8 | Juice 10 | Depth 12 | Curve 10 | Fair 8 | Loop 6 | Polish 6 | Total |
|---|---|---|---|---|---|---|---|---|---|
| starfall | 40.0 | 8 | 9 | 9 | 8 | 7 | 5 | 5 | 91.0 |
| stack | 39.9 | 7 | 8 | 8 | 9 | 7 | 5 | 5 | 88.9 |
| orbit | 39.2 | 7 | 8 | 9 | 8 | 7 | 5 | 5 | 88.2 |
| breaker | 37.9 | 7 | 8 | 8 | 8 | 6 | 5 | 5 | 84.9 |
| serpent | 37.6 | 7 | 7 | 8 | 7 | 6 | 5 | 5 | 82.6 |

None reaches 95 yet. Depth (a risk/reward choice that changes how you play) and Curve (new things appear as you improve) are where
all five lose points. They are the best this arcade has, and the ten games they replaced scored under 45.
