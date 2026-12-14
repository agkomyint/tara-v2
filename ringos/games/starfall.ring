# STARFALL: hold A to fire, slide to dodge. Every 8th kill drops a power-up that doubles your fire rate.
# Enemies that reach the bottom cost a life. Kill streaks without being hit multiply your points.
# FUN keys: 0 1 4
gate = 0
bx = new 8
by = new 8
ex = new 8
ey = new 8
eh = new 8
fx = new 8
fy = new 8
px = 150
life = 3
score = 0
combo = 0
kills = 0
cool = 0
rapid = 0
inv = 0
t = 0
age = 0
over = 0
saved = 0
pwx = 0
pwy = 0 - 20
best = load(0)
heart 1 == 1
  clear(0)
  age = age + 1
  for i 0 30
    pixel(i * 53 % 320, (i * 29 + age * (1 + i % 3)) % 200, 8 - (i % 2))
  if over == 0
    if key(0)
      px = px - 4
    if key(1)
      px = px + 4
    px = max(8, min(304, px))
    if cool > 0
      cool = cool - 1
    if rapid > 0
      rapid = rapid - 1
    if key(4) and cool == 0
      cool = 12
      if rapid > 0
        cool = 5
      for i 0 8
        if by[i] <= 0
          bx[i] = px + 7
          by[i] = 176
          i = 99
      beep(900, 12)
    if inv > 0
      inv = inv - 1
    t = t + 1
    gap = max(16, 60 - score / 6)
    if t >= gap
      t = 0
      for i 0 8
        if ey[i] <= 0
          ex[i] = 10 + rnd(290)
          ey[i] = 4
          eh[i] = 1
          if score > 80 and rnd(4) == 0
            eh[i] = 2
          i = 99
    es = 1 + score / 80
    if es > 3
      es = 3
    for i 0 8
      if by[i] > 0
        by[i] = by[i] - 6
        if by[i] <= 0
          by[i] = 0
      if ey[i] > 0
        ey[i] = ey[i] + es
        if rnd(220 - min(150, score / 2)) == 0
          for j 0 8
            if fy[j] <= 0
              fx[j] = ex[i] + 7
              fy[j] = ey[i] + 12
              j = 99
        if ey[i] > 196
          ey[i] = 0
          life = life - 1
          combo = 0
          shake(6)
          beep(150, 120)
          if life <= 0
            over = 1
      if fy[i] > 0
        fy[i] = fy[i] + 3
        if fy[i] > 200
          fy[i] = 0
    for i 0 8
      for j 0 8
        if by[i] > 0 and ey[j] > 0
          if overlap(bx[i], by[i], 3, 8, ex[j], ey[j], 16, 12)
            by[i] = 0
            eh[j] = eh[j] - 1
            beep(300, 15)
            if eh[j] <= 0
              ey[j] = 0
              kills = kills + 1
              combo = combo + 1
              score = score + 5 * min(combo, 6)
              beep(520 + min(combo, 10) * 60, 40)
              shake(2)
              if kills % 8 == 0
                pwx = ex[j]
                pwy = 4
    if pwy > 0
      pwy = pwy + 2
      if pwy > 200
        pwy = 0 - 20
      if overlap(px, 182, 16, 10, pwx, pwy, 8, 8)
        rapid = 420
        pwy = 0 - 20
        score = score + 20
        beep(1300, 120)
    if inv == 0
      for i 0 8
        hit = 0
        if fy[i] > 0 and overlap(px, 182, 16, 10, fx[i], fy[i], 3, 6)
          hit = 1
          fy[i] = 0
        if ey[i] > 0 and overlap(px, 182, 16, 10, ex[i], ey[i], 16, 12)
          hit = 1
          ey[i] = 0
        if hit == 1
          life = life - 1
          combo = 0
          inv = 90
          shake(8)
          beep(110, 200)
          if life <= 0
            over = 1
  for i 0 8
    if ey[i] > 0
      c = 12
      if eh[i] == 2
        c = 13
      rect(ex[i], ey[i], 16, 12, c)
      rect(ex[i] + 3, ey[i] + 4, 3, 3, 15)
      rect(ex[i] + 10, ey[i] + 4, 3, 3, 15)
    if by[i] > 0
      rect(bx[i], by[i], 3, 8, 15)
    if fy[i] > 0
      rect(fx[i], fy[i], 3, 6, 14)
  if pwy > 0
    rect(pwx, pwy, 8, 8, 10)
  if over == 0 and (inv == 0 or age % 6 < 3)
    rect(px, 186, 16, 6, 11)
    rect(px + 6, 180, 4, 6, 11)
  text(4, 4, "SCORE", 15)
  num(52, 4, score, 15)
  text(112, 4, "LIVES", 15)
  num(160, 4, life, 15)
  if combo > 1
    text(196, 4, "X", 14)
    num(208, 4, min(combo, 6), 14)
  text(248, 4, "BEST", 7)
  num(288, 4, best, 7)
  if age < 240
    text(60, 100, "ARROWS MOVE   HOLD A FIRE", 7)
  if over == 1
    rect(60, 70, 200, 60, 1)
    rect(60, 70, 200, 1, 15)
    rect(60, 129, 200, 1, 15)
    text(124, 80, "GAME OVER", 14)
    text(84, 100, "A retry     ESC menu", 15)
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
      life = 3
      combo = 0
      kills = 0
      rapid = 0
      t = 0
      over = 0
      pwy = 0 - 20
      for i 0 8
        by[i] = 0
        ey[i] = 0
        fy[i] = 0
  frame()
