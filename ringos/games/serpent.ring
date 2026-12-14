# SERPENT: eat to grow, never touch yourself, the walls or the rocks. Eat fast to chain a multiplier.
# Gold apples are worth 5 but vanish quickly. Every 6th apple drops a rock, and the snake keeps speeding up.
# FUN keys: 0 1 2 3
gate = 0
bsx = bytes 600
bsy = bytes 600
occ = bytes 600
hd = 0
len = 1
idle = 0
dx = 0
dy = 0
nx = 0
ny = 0
hx = 10
hy = 9
fx = 15
fy = 9
gx = 0 - 1
gy = 0
gt = 0
tick = 0
since = 0
chain = 0
score = 0
eaten = 0
over = 0
saved = 0
age = 0
best = load(0)
for i 0 600
  occ[i] = 0
bsx{0} = 10
bsy{0} = 9
occ[9 * 32 + 10] = 1
hd = 0
heart 1 == 1
  clear(0)
  age = age + 1
  if over == 0
    if key(0) and dx == 0
      nx = 0 - 1
      ny = 0
    if key(1) and dx == 0
      nx = 1
      ny = 0
    if key(2) and dy == 0
      nx = 0
      ny = 0 - 1
    if key(3) and dy == 0
      nx = 0
      ny = 1
    if nx == 0 and ny == 0
      idle = idle + 1
      if idle > 150
        nx = 1
    spd = max(3, 9 - eaten / 4)
    tick = tick + 1
    since = since + 1
    if gt > 0
      gt = gt - 1
      if gt == 0
        gx = 0 - 1
    if tick >= spd and (nx != 0 or ny != 0)
      tick = 0
      if nx != dx or ny != dy
        beep(240, 6)
      dx = nx
      dy = ny
      hx = hx + dx
      hy = hy + dy
      if hx < 0 or hx > 31 or hy < 0 or hy > 17
        over = 1
      else
        if occ[hy * 32 + hx] == 1
          over = 1
      if over == 1
        shake(10)
        beep(120, 300)
      else
        hd = (hd + 1) % 600
        bsx{hd} = hx
        bsy{hd} = hy
        occ[hy * 32 + hx] = 1
        ate = 0
        if hx == fx and hy == fy
          ate = 1
          if since < 90
            chain = min(chain + 1, 5)
          else
            chain = 1
          since = 0
          score = score + chain
          eaten = eaten + 1
          beep(500 + chain * 100, 40)
          shake(1)
          for tries 0 30
            fx = rnd(32)
            fy = rnd(18)
            if occ[fy * 32 + fx] == 0
              tries = 99
          if eaten % 6 == 0
            for tries 0 30
              rx = rnd(32)
              ry = rnd(18)
              if occ[ry * 32 + rx] == 0 and abs(rx - hx) + abs(ry - hy) > 4 and (rx != fx or ry != fy)
                occ[ry * 32 + rx] = 2
                tries = 99
            beep(200, 90)
          if eaten % 5 == 0 and gx < 0
            for tries 0 30
              gx = rnd(32)
              gy = rnd(18)
              if occ[gy * 32 + gx] == 0 and (gx != fx or gy != fy)
                gt = 150
                tries = 99
              else
                gx = 0 - 1
        if gx >= 0 and hx == gx and hy == gy
          ate = 1
          score = score + 5
          gx = 0 - 1
          gt = 0
          beep(1300, 120)
          shake(3)
        if ate == 0
          ti = (hd - len + 600) % 600
          occ[bsy{ti} * 32 + bsx{ti}] = 0
        else
          len = len + 1
  for i 0 576
    if occ[i] == 2
      rect((i % 32) * 10, 16 + (i / 32) * 10, 10, 10, 7)
      rect((i % 32) * 10 + 1, 17 + (i / 32) * 10, 8, 8, 8)
  for i 0 len
    j = (hd - i + 600) % 600
    c = 2
    if i % 2 == 1
      c = 3
    if i == 0
      c = 10
    rect(bsx{j} * 10, 16 + bsy{j} * 10, 9, 9, c)
  rect(fx * 10 + 1, 17 + fy * 10, 8, 8, 12)
  rect(fx * 10 + 4, 16 + fy * 10, 2, 2, 2)
  if gx >= 0 and (gt > 40 or age % 8 < 4)
    rect(gx * 10 + 1, 17 + gy * 10, 8, 8, 14)
  text(4, 4, "SCORE", 15)
  num(52, 4, score, 15)
  if chain > 1 and since < 90
    text(112, 4, "CHAIN X", 14)
    num(176, 4, chain, 14)
  text(228, 4, "BEST", 7)
  num(268, 4, best, 7)
  if age < 240
    text(60, 110, "ARROWS STEER THE SNAKE", 7)
  if over == 1
    rect(60, 70, 200, 60, 1)
    rect(60, 70, 200, 1, 15)
    rect(60, 129, 200, 1, 15)
    text(124, 80, "GAME OVER", 14)
    text(72, 100, "any key retry   ESC menu", 15)
    gate = gate + 1
    if saved == 0
      saved = 1
      save(1, score)
      save(2, load(2) + 1)
      if score > best
        best = score
        save(0, best)
    if (key(4) or key(0) or key(1) or key(2) or key(3)) and gate > 40
      gate = 0
      saved = 0
      score = 0
      eaten = 0
      chain = 0
      since = 0
      len = 1
      idle = 0
      dx = 0
      dy = 0
      nx = 0
      ny = 0
      hx = 10
      hy = 9
      fx = 15
      fy = 9
      gx = 0 - 1
      gt = 0
      tick = 0
      for i 0 600
        occ[i] = 0
      bsx{0} = 10
      bsy{0} = 9
      occ[9 * 32 + 10] = 1
      hd = 0
      over = 0
  frame()
