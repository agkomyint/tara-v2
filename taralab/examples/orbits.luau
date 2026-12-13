-- Sun, Earth and Moon in real units: metres, kilograms, seconds. Every body pulls on every other one.
-- Gravity is a formula over *nearby things*: psum(body, 0, ...) adds up a formula for every other body
-- (radius 0 = all of them); `other.mass` is that body's mass and dist() the distance to it.
-- Motion is leapfrog (kick, drift, kick), which keeps orbits stable for a long time.
-- To watch the Moon circle the Earth, the "Moon to Earth (km)" measurement is the clearest view at this scale.
-- Try: make the Sun 2x heavier, weaken gravity, or speed the clock up. Watch "total energy": it should stay put.
local G = 6.6743e-11
local AU = 1.495978707e11

function setup()
  param{name = "gravity", value = 1, min = 0.2, max = 3, about = "strength of gravity, 1 = the real one", owner = "nature"}
  param{name = "sun_mass", value = 1, min = 0.2, max = 3, about = "how heavy the Sun is, 1 = real", owner = "nature"}
  param{name = "hours", value = 3, min = 0.25, max = 12, about = "simulated hours per tick (smaller = more accurate, slower)", owner = "nature"}

  local ms, me, mm = 1.98847e30, 5.9722e24, 7.342e22
  local re, rm = AU, 3.844e8
  local ve = math.sqrt(G * ms / re)
  local vm = math.sqrt(G * me / rm)
  local fm, fe = mm / (me + mm), me / (me + mm)
  -- the Earth-Moon pair moves on a circle round the Sun; Earth and Moon circle their shared centre
  local earth_v = ve - vm * fm
  local moon_v = ve + vm * fe
  local sun_v = -(me * earth_v + mm * moon_v) / ms

  spawn{kind = "body", props = {name = "Sun", x = 0, y = 0, z = 0, vx = 0, vy = sun_v, mass = ms, star = 1, earth = 0, moon = 0, moon_km = 0, energy = 0, look = 1, size = 10}}
  spawn{kind = "body", props = {name = "Earth", x = re - rm * fm, y = 0, z = 0, vx = 0, vy = earth_v, mass = me, star = 0, earth = 1, moon = 0, moon_km = 0, energy = 0, look = 0, size = 3}}
  spawn{kind = "body", props = {name = "Moon", x = re + rm * fe, y = 0, z = 0, vx = 0, vy = moon_v, mass = mm, star = 0, earth = 0, moon = 1, moon_km = 0, energy = 0, look = 0.4, size = 1}}

  -- a faint ring marking Earth's path (decoration only: no rules touch it)
  for i = 0, 359, 3 do
    local a = math.rad(i)
    spawn{kind = "path", props = {x = re * math.cos(a), y = re * math.sin(a), z = 0, look = 0.25, size = 0}}
  end

  -- acceleration along one axis: G * sum over the other bodies of m * (their position - mine) / distance^3
  local function pull(axis)
    return "gravity * " .. G .. " * psum(body, 0, other.mass * if(other.star == 1, sun_mass, 1) * (other." .. axis .. " - " .. axis .. ") / pow(dist(), 3))"
  end
  add_rule{name = "kick", kind = "body", set = {vx = "vx + " .. pull("x") .. " * hours * 1800", vy = "vy + " .. pull("y") .. " * hours * 1800"}}
  add_rule{name = "drift", kind = "body", set = {x = "x + vx * hours * 3600", y = "y + vy * hours * 3600"}}
  add_rule{name = "kick again", kind = "body", set = {vx = "vx + " .. pull("x") .. " * hours * 1800", vy = "vy + " .. pull("y") .. " * hours * 1800"}}

  -- for the measurements: each body's energy (movement + its half of every pair's gravity), and how far the Moon is from the Earth
  add_rule{name = "energy", kind = "body", set = {
    energy = "0.5 * mass * (vx * vx + vy * vy) - 0.5 * gravity * " .. G .. " * mass * psum(body, 0, other.mass * if(other.star == 1, sun_mass, 1) / dist())"}}
  add_rule{name = "moon distance", kind = "body", when = "moon == 1", set = {moon_km = "psum(body, 0, other.earth * dist()) / 1000"}}

  define_metric{name = "total energy (J)", kind = "body", prop = "energy", op = "sum"}
  define_metric{name = "Moon to Earth (km)", kind = "body", prop = "moon_km", op = "max"}

  view{x = "x", y = "y", z = "z", color = "look", size = "size", shape = "sphere", mode = "3d"}
  camera{yaw = 0, pitch = 90, distance = 1.1, fov = 0}
  light{yaw = 300, pitch = 55, ambient = 0.6, strength = 0.5, ground = false, grid = false}
end
