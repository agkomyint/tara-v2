# STACK: drop the sliding block onto the tower. Only the overlap survives, so aim true.
# Land dead-centre three times running and the block grows back. The slider keeps getting faster.
# FUN keys: 4
gate = 0
lx = new 10
lw = new 10
lx[0] = 110
lw[0] = 100
cw = 100
cx = 0
dir = 1
sp = 2
n = 0
score = 0
streak = 0
tmr = 0
held = 1
over = 0
saved = 0
age = 0
dbx = 0
dbw = 0
dby = 0
dbl = 0
best = load(0)
heart 1 == 1
  clear(0)
  age = age + 1
  for i 0 30
    c = 8
    if (age / 15 + i) % 5 == 0
      c = 15
    pixel(i * 71 % 320, i * 43 % 120, c)
  if over == 0
    cx = cx + dir * sp
    if cx < 0
      cx = 0
      dir = 1
    if cx > 320 - cw
      cx = 320 - cw
      dir = -1
    tmr = tmr + 1
    go = 0
    if key(4) and held == 0
      go = 1
    if key(4) == 0
      held = 0
    if tmr > 240
      go = 1
    if go == 1
      held = 1
      tmr = 0
      left = max(cx, lx[0])
      right = min(cx + cw, lx[0] + lw[0])
      ov = right - left
      if ov <= 0
        over = 1
        shake(10)
        dbx = cx
        dbw = cw
        dby = 132
        dbl = 40
      else
        if abs(cx - lx[0]) <= 3
          cx = lx[0]
          ov = lw[0]
          streak = streak + 1
          score = score + 1 + min(streak, 5)
          beep(500 + min(streak, 10) * 90, 50)
          shake(2)
          if streak >= 3
            ov = min(100, ov + 4)
        else
          streak = 0
          score = score + 1
          beep(300, 30)
          if cx < lx[0]
            dbx = cx
            dbw = lx[0] - cx
          else
            dbx = lx[0] + lw[0]
            dbw = cx + cw - dbx
          dby = 132
          dbl = 30
          cx = left
        cw = ov
        for i 0 9
          j = 9 - i
          lx[j] = lx[j - 1]
          lw[j] = lw[j - 1]
        lx[0] = cx
        lw[0] = cw
        n = n + 1
        sp = min(12, 2 + n / 4)
        if n % 2 == 0
          cx = 0
          dir = 1
        else
          cx = 320 - cw
          dir = -1
  for i 0 10
    if lw[9 - i] > 0
      k = 9 - i
      c = 16 + ((n - k) * 11) % 200
      rect(lx[k], 140 + k * 8, lw[k], 8, c)
      rect(lx[k], 140 + k * 8, lw[k], 1, 15)
  if dbl > 0
    dbl = dbl - 1
    dby = dby + 5
    rect(dbx, dby, dbw, 8, 4)
  if over == 0
    rect(cx, 132, cw, 8, 11)
    rect(cx, 132, cw, 1, 15)
  text(4, 4, "HEIGHT", 15)
  num(60, 4, score, 15)
  text(216, 4, "BEST", 15)
  num(256, 4, best, 15)
  if streak > 1
    text(124, 20, "PERFECT X", 14)
    num(208, 20, streak, 14)
  if age < 300
    text(80, 176, "A DROPS THE BLOCK", 7)
  if over == 1
    rect(60, 50, 200, 56, 1)
    rect(60, 50, 200, 1, 15)
    rect(60, 105, 200, 1, 15)
    text(124, 60, "GAME OVER", 14)
    text(84, 84, "A retry     ESC menu", 15)
    gate = gate + 1
    if saved == 0
      saved = 1
      beep(140, 300)
      save(1, score)
      save(2, load(2) + 1)
      if score > best
        best = score
        save(0, best)
    if key(4) and gate > 40
      gate = 0
      saved = 0
      score = 0
      streak = 0
      n = 0
      sp = 2
      over = 0
      held = 1
      tmr = 0
      cw = 100
      cx = 0
      dir = 1
      for i 0 10
        lw[i] = 0
      lx[0] = 110
      lw[0] = 100
  frame()
