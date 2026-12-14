# ORBIT: swing round the planet, hop between two orbits, grab stars, dodge rocks.
# Stay in one orbit to build a multiplier; hopping resets it. Gold stars are worth 5.
# FUN keys: 0 1 4
gate = 0
ang = new 12
rad = new 12
kind = new 12
tpx = bytes 8
tpy = bytes 8
a = 270
r = 62
lane = 1
held = 0
score = 0
streak = 0
mult = 1
over = 0
t = 0
age = 0
flash = 0
best = load(0)
saved = 0
heart 1 == 1
  clear(0)
  age = age + 1
  for i 0 40
    c = 8
    if (age / 12 + i) % 6 == 0
      c = 15
    pixel(i * 53 % 320, i * 37 % 200, c)
  if over == 0
    da = 3
    if lane == 0
      da = 5
    if key(0)
      a = a - da
    if key(1)
      a = a + da
    if a < 0
      a = a + 360
    if a >= 360
      a = a - 360
    if key(4) and held == 0
      lane = 1 - lane
      held = 1
      streak = 0
      mult = 1
      beep(420, 25)
    if key(4) == 0
      held = 0
    target = 32
    if lane == 1
      target = 62
    if r < target
      r = r + 5
    if r > target
      r = r - 5
    t = t + 1
    gap = max(14, 44 - score / 2)
    if t >= gap
      t = 0
      n = 1
      if score > 12 and rnd(3) == 0
        n = 2
      for k 0 n
        for i 0 12
          if rad[i] == 0
            ang[i] = rnd(360)
            if rnd(3) == 0 and age > 400
              ang[i] = a
            rad[i] = 940
            kind[i] = 0
            roll = rnd(10)
            if roll < 3
              kind[i] = 1
            if roll == 9
              kind[i] = 2
            i = 99
  sx = 160 + r * cos(a) / 1000
  sy = 100 + r * sin(a) / 1000
  if flash > 0
    flash = flash - 1
  gc = 8
  if flash > 0
    gc = 11
  for i 0 72
    pixel(160 + 32 * cos(i * 5) / 1000, 100 + 32 * sin(i * 5) / 1000, gc)
    pixel(160 + 62 * cos(i * 5) / 1000, 100 + 62 * sin(i * 5) / 1000, gc)
  rect(152, 92, 16, 16, 9)
  rect(154, 90, 12, 20, 9)
  rect(150, 94, 20, 12, 9)
  rect(156, 96, 6, 6, 11)
  sp = min(18, 5 + score / 4)
  for i 0 12
    if rad[i] > 0
      if over == 0
        rad[i] = rad[i] - sp
      ox = 160 + rad[i] * cos(ang[i]) / 10000
      oy = 100 + rad[i] * sin(ang[i]) / 10000
      if rad[i] < 120
        rad[i] = 0
      else
        if kind[i] == 0
          rect(ox - 4, oy - 4, 8, 8, 12)
          rect(ox - 2, oy - 2, 4, 4, 4)
        else
          c = 14
          if kind[i] == 2
            c = 13
          rect(ox - 3, oy - 3, 6, 6, c)
          pixel(ox, oy - 5, 15)
          pixel(ox, oy + 5, 15)
        if over == 0 and overlap(sx - 4, sy - 4, 8, 8, ox - 4, oy - 4, 8, 8)
          if kind[i] == 0
            over = 1
            shake(10)
          else
            pts = 1
            if kind[i] == 2
              pts = 5
            score = score + pts * mult
            streak = streak + 1
            mult = min(4, 1 + streak / 3)
            rad[i] = 0
            flash = 6
            beep(700 + mult * 120 + kind[i] * 200, 40)
            shake(2)
  if over == 0
    for i 0 7
      j = 7 - i
      tpx{j} = tpx{j - 1}
      tpy{j} = tpy{j - 1}
    tpx{0} = sx
    tpy{0} = sy
  for i 0 8
    pixel(tpx{i}, tpy{i}, 2 + (i < 4) * 8)
  line(160, 100, sx, sy, 8)
  rect(sx - 3, sy - 3, 7, 7, 10)
  rect(sx - 1, sy - 1, 3, 3, 15)
  text(4, 4, "SCORE", 15)
  num(52, 4, score, 15)
  text(124, 4, "X", 14)
  num(136, 4, mult, 14)
  text(200, 4, "BEST", 15)
  num(240, 4, best, 15)
  if age < 300
    text(40, 184, "ARROWS SWING   A HOP ORBIT", 7)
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
      save(1, score)
      save(2, load(2) + 1)
      if score > best
        best = score
        save(0, best)
    if key(4) and gate > 40
      gate = 0
      saved = 0
      a = 270
      r = 62
      lane = 1
      score = 0
      streak = 0
      mult = 1
      over = 0
      t = 0
      for i 0 12
        rad[i] = 0
  frame()
