# ORBIT: circle a planet, hop between two orbits, grab stars, dodge rocks.
# Left/right swing round the planet, A hops to the other orbit. Radii are x10 inside the arrays.
gate = 0
ang = new 10
rad = new 10
kind = new 10
a = 270
r = 75
lane = 1
held = 0
score = 0
over = 0
t = 0
best = load(0)
saved = 0
heart 1 == 1
  clear(0)
  if over == 0
    if key(0)
      a = a - 4
    if key(1)
      a = a + 4
    if a < 0
      a = a + 360
    if a >= 360
      a = a - 360
    if key(4) and held == 0
      lane = 1 - lane
      held = 1
      beep(520, 30)
    if key(4) == 0
      held = 0
    target = 40
    if lane == 1
      target = 75
    if r < target
      r = r + 5
    if r > target
      r = r - 5
    t = t + 1
    gap = max(12, 40 - score)
    if t >= gap
      t = 0
      for i 0 10
        if rad[i] == 0
          ang[i] = rnd(360)
          rad[i] = 900
          kind[i] = 0
          if rnd(3) == 0
            kind[i] = 1
          i = 99
  sx = 160 + r * cos(a) / 1000
  sy = 100 + r * sin(a) / 1000
  # orbit guides and the planet
  for i 0 72
    pixel(160 + 40 * cos(i * 5) / 1000, 100 + 40 * sin(i * 5) / 1000, 8)
    pixel(160 + 75 * cos(i * 5) / 1000, 100 + 75 * sin(i * 5) / 1000, 8)
  rect(152, 92, 16, 16, 9)
  rect(154, 90, 12, 20, 9)
  rect(150, 94, 20, 12, 9)
  rect(156, 96, 6, 6, 11)
  # things flying in
  sp = min(20, 6 + score / 3)
  for i 0 10
    if rad[i] > 0
      if over == 0
        rad[i] = rad[i] - sp
      ox = 160 + rad[i] * cos(ang[i]) / 10000
      oy = 100 + rad[i] * sin(ang[i]) / 10000
      if rad[i] < 120
        rad[i] = 0
      else
        if kind[i] == 1
          rect(ox - 3, oy - 3, 6, 6, 14)
          pixel(ox, oy - 5, 15)
        else
          rect(ox - 4, oy - 4, 8, 8, 12)
          rect(ox - 2, oy - 2, 4, 4, 4)
        if over == 0 and overlap(sx - 4, sy - 4, 8, 8, ox - 4, oy - 4, 8, 8)
          if kind[i] == 1
            score = score + 1
            rad[i] = 0
            beep(1100, 40)
          else
            over = 1
            shake(8)
  line(160, 100, sx, sy, 8)
  rect(sx - 3, sy - 3, 7, 7, 10)
  rect(sx - 1, sy - 1, 3, 3, 15)
  text(4, 4, "STARS", 15)
  num(52, 4, score, 15)
  text(200, 4, "BEST", 15)
  num(240, 4, best, 15)
  if over == 1
    rect(60, 70, 200, 60, 1)
    rect(60, 70, 200, 1, 15)
    rect(60, 129, 200, 1, 15)
    text(124, 80, "GAME OVER", 14)
    text(84, 100, "A retry     ESC menu", 15)
    gate = gate + 1
    if saved == 0
      saved = 1
      beep(150, 300)
      if score > best
        best = score
        save(0, best)
    if key(4) and gate > 40
      gate = 0
      saved = 0
      a = 270
      r = 75
      lane = 1
      score = 0
      over = 0
      t = 0
      for i 0 10
        rad[i] = 0
  frame()
