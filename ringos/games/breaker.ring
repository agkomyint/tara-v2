# BREAKER: bounce the ball, smash the wall. Chain bricks without touching the paddle for a bigger multiplier.
# Hit the ball with the edge of the paddle to steer it. The wall comes back faster each time you clear it.
# FUN keys: 0 1 4
gate = 0
br = bytes 48
px = 140
bx = 157
by = 170
vx = 0
vy = 0
serve = 200
pw = 40
hits = 0
score = 0
lives = 3
level = 1
left = 0
combo = 0
over = 0
saved = 0
age = 0
best = load(0)
pxs = new 10
pys = new 10
pvx = new 10
pvy = new 10
pl = new 10
pc = new 10
for i 0 48
  br[i] = 0
heart 1 == 1
  clear(0)
  age = age + 1
  if left == 0 and over == 0
    for i 0 48
      br[i] = 1
      if i < 16
        br[i] = 2
    left = 48
    serve = 200
    pw = max(16, 44 - level * 4)
    vx = 0
    vy = 0
    bx = px + pw / 2 - 3
    by = 176
    beep(900, 60)
  if over == 0
    if key(0)
      px = px - 6
    if key(1)
      px = px + 6
    if px < 0
      px = 0
    if px > 320 - pw
      px = 320 - pw
    if vy == 0
      bx = px + pw / 2 - 3
      by = 176
      serve = serve - 1
      if serve <= 0 or key(4)
        vy = 0 - min(7, 3 + level)
        vx = 1
        serve = 200
        combo = 0
    else
      nx = bx + vx
      cx = nx + 3
      cy = by + 3
      if vx > 0
        cx = nx + 6
      if cx < 0
        nx = 0
        vx = abs(vx)
        beep(300, 15)
      if cx > 319
        nx = 313
        vx = 0 - abs(vx)
        beep(300, 15)
      col = (cx - 16) / 36
      row = (cy - 28) / 12
      if cx >= 16 and cy >= 28 and col < 8 and row < 6 and nx >= 0
        if br[row * 8 + col] > 0
          vx = 0 - vx
          br[row * 8 + col] = br[row * 8 + col] - 1
          if br[row * 8 + col] == 0
            left = left - 1
            combo = combo + 1
            score = score + 10 * min(combo, 8)
            beep(500 + min(combo, 12) * 70, 35)
            shake(1)
            for k 0 10
              if pl[k] == 0
                pxs[k] = 16 + col * 36 + 18
                pys[k] = 28 + row * 12 + 6
                pvx[k] = rnd(7) - 3
                pvy[k] = rnd(5) - 3
                pl[k] = 18
                pc[k] = 9 + row
          else
            beep(260, 20)
      bx = nx
      ny = by + vy
      cx = bx + 3
      cy = ny + 3
      if vy < 0
        cy = ny
      else
        cy = ny + 6
      if cy < 14
        ny = 14
        vy = abs(vy)
        beep(300, 15)
      col = (cx - 16) / 36
      row = (cy - 28) / 12
      if cx >= 16 and cy >= 28 and col < 8 and row < 6
        if br[row * 8 + col] > 0
          vy = 0 - vy
          br[row * 8 + col] = br[row * 8 + col] - 1
          if br[row * 8 + col] == 0
            left = left - 1
            combo = combo + 1
            score = score + 10 * min(combo, 8)
            beep(500 + min(combo, 12) * 70, 35)
            shake(1)
            for k 0 10
              if pl[k] == 0
                pxs[k] = 16 + col * 36 + 18
                pys[k] = 28 + row * 12 + 6
                pvx[k] = rnd(7) - 3
                pvy[k] = rnd(5) - 3
                pl[k] = 18
                pc[k] = 9 + row
          else
            beep(260, 20)
      by = ny
      if vy > 0 and by + 6 >= 188 and by + 6 <= 206 and bx + 6 > px and bx < px + pw
        hits = hits + 1
        sp = min(12, 3 + level + hits / 5)
        vy = 0 - sp
        vx = (bx + 3 - px - pw / 2) * sp / 24
        if vx == 0
          vx = 1
        combo = 0
        by = 181
        if sp > 8
          shake(1)
        beep(220, 25)
      if by > 205
        lives = lives - 1
        vy = 0
        vx = 0
        combo = 0
        serve = 200
        shake(8)
        beep(120, 250)
        if lives == 0
          over = 1
    if left == 0
      level = level + 1
  for k 0 10
    if pl[k] > 0
      pxs[k] = pxs[k] + pvx[k]
      pys[k] = pys[k] + pvy[k]
      pvy[k] = pvy[k] + 1
      pl[k] = pl[k] - 1
      rect(pxs[k], pys[k], 2, 2, pc[k])
  for i 0 48
    if br[i] > 0
      c = 4 + i / 8
      if br[i] == 2
        c = 12 + 0
      rect(16 + (i % 8) * 36 + 1, 28 + (i / 8) * 12 + 1, 34, 10, c)
      rect(16 + (i % 8) * 36 + 1, 28 + (i / 8) * 12 + 1, 34, 2, 15 - (br[i] == 1) * 6)
  rect(px, 190, pw, 6, 11)
  rect(px + pw / 2 - 6, 190, 12, 6, 15)
  rect(bx, by, 6, 6, 14)
  text(4, 2, "SCORE", 15)
  num(52, 2, score, 15)
  text(112, 2, "LIVES", 15)
  num(160, 2, lives, 15)
  if combo > 1
    text(196, 2, "COMBO", 14)
    num(244, 2, combo, 14)
  else
    text(220, 2, "BEST", 7)
    num(260, 2, best, 7)
  if age < 240
    text(48, 112, "ARROWS MOVE   A LAUNCH", 7)
  if over == 1
    rect(60, 90, 200, 60, 1)
    rect(60, 90, 200, 1, 15)
    rect(60, 149, 200, 1, 15)
    text(124, 100, "GAME OVER", 14)
    text(84, 120, "A retry     ESC menu", 15)
    gate = gate + 1
    if saved == 0
      saved = 1
      save(1, score)
      save(2, load(2) + 1)
      if score > best
        best = score
        save(0, best)
    if key(4) and gate > 40
      gate = 0
      saved = 0
      score = 0
      hits = 0
      lives = 3
      level = 1
      hits = 0
      left = 0
      over = 0
      vy = 0
  frame()
