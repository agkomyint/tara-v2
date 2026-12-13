-- Particle life: a few kinds of particles that each attract or repel the others. Nothing is drawn by hand:
-- life-like clumps, chains and chasers appear from one rule. Each particle carries its own row of the
-- "who attracts whom" table (a0..a3, one number per kind it meets), so you can click a particle in the
-- Inspect tab and change its row, or press the dice (a different seed) for a new table.
-- The rule uses psum(p, reach, ...): a formula added up over every particle within `reach`, where `other.`
-- is the neighbour and dist() the distance. Very close particles always push apart (the "core").
local KINDS = 4
local COUNT = 1500
local W, H = 1000, 1000

function setup()
  param{name = "strength", value = 1, min = 0, max = 3, about = "how hard particles pull and push", owner = "nature"}
  param{name = "friction", value = 6, min = 0.5, max = 20, about = "how quickly motion dies away", owner = "nature"}
  param{name = "reach", value = 60, min = 20, max = 150, about = "how far a particle feels others", owner = "nature"}
  param{name = "core", value = 0.3, min = 0.05, max = 0.8, about = "fraction of the reach where everything repels", owner = "nature"}
  param{name = "charge_effect", value = 0, min = 0, max = 1, about = "extra: like charges repel, opposites attract", owner = "nature"}
  param{name = "top_speed", value = 400, min = 50, max = 1000, about = "speed limit", owner = "nature"}

  -- the table of attractions, random but repeatable for the seed: -1 (repel) .. 1 (attract)
  local table_ = {}
  for i = 0, KINDS - 1 do
    table_[i] = {}
    for j = 0, KINDS - 1 do table_[i][j] = math.floor((random() * 2 - 1) * 100) / 100 end
  end
  for n = 1, COUNT do
    local k = math.floor(random() * KINDS)
    local p = {x = random() * W, y = random() * H, vx = 0, vy = 0, species = k, charge = k % 3 - 1, ke = 0, crowd = 0}
    for j = 0, KINDS - 1 do p["a" .. j] = table_[k][j] end
    spawn{kind = "p", props = p}
  end

  -- how strongly I feel a neighbour of kind `other.species`: my own row, picked by their kind
  local pick = "a" .. (KINDS - 1)
  for j = KINDS - 2, 0, -1 do pick = "if(other.species == " .. j .. ", a" .. j .. ", " .. pick .. ")" end
  local t = "(dist() / reach)"
  local f = "if(" .. t .. " < core, " .. t .. " / core - 1, (" .. pick .. " - charge_effect * charge * other.charge) * (1 - abs(1 + core - 2 * " .. t .. ") / (1 - core)))"
  local function push(axis)
    return "psum(p, reach, " .. f .. " * (other." .. axis .. " - " .. axis .. ") / max(dist(), 0.000001)) * strength * 10 * reach / 60"
  end
  -- 1/60 s per tick
  add_rule{name = "forces", kind = "p", set = {vx = "vx + " .. push("x") .. " / 60", vy = "vy + " .. push("y") .. " / 60"}}
  add_rule{name = "friction", kind = "p", set = {vx = "vx * exp(-friction / 60)", vy = "vy * exp(-friction / 60)"}}
  add_rule{name = "speed limit", kind = "p", set = {
    vx = "vx * min(1, top_speed / max(sqrt(vx * vx + vy * vy), 0.000001))", vy = "vy * min(1, top_speed / max(sqrt(vx * vx + vy * vy), 0.000001))"}}
  add_rule{name = "move", kind = "p", set = {x = "x + vx / 60", y = "y + vy / 60"}}
  add_rule{name = "walls", kind = "p", set = {
    vx = "if(x < 0 or x > " .. W .. ", 0 - vx, vx)", vy = "if(y < 0 or y > " .. H .. ", 0 - vy, vy)",
    x = "clamp(if(x < 0, 0 - x, if(x > " .. W .. ", " .. 2 * W .. " - x, x)), 0, " .. W .. ")",
    y = "clamp(if(y < 0, 0 - y, if(y > " .. H .. ", " .. 2 * H .. " - y, y)), 0, " .. H .. ")"}}
  -- measurements (every 10th tick, they cost a little)
  add_rule{name = "measure", kind = "p", every = 10, set = {ke = "0.5 * (vx * vx + vy * vy)", crowd = "pcount(p, reach / 2)"}}

  define_metric{name = "particles", kind = "p", op = "count"}
  define_metric{name = "kinetic energy (mean)", kind = "p", prop = "ke", op = "mean"}
  define_metric{name = "crowding (neighbours within reach/2)", kind = "p", prop = "crowd", op = "mean"}

  view{x = "x", y = "y", color = "species"}
end
