-- Rigid bodies: a tower of boxes and a ball thrown at it. Metres, kilograms, seconds.
-- Every body is also a thing, so the 3D view draws it and rules can read x, y, z, speed.
function setup()
  param{name = "ball_speed", value = 12, min = 0, max = 30, about = "how fast the ball is thrown (m/s)", owner = "human"}
  param{name = "friction", value = 0.5, min = 0, max = 1, about = "grip between surfaces", owner = "nature"}

  physics{gravity = 9.81}
  floor{friction = 0.5, restitution = 0.2}

  for level = 0, 5 do
    body{shape = "box", size = {1, 1, 1}, mass = 10, at = {0, 0, 0.5 + level}, friction = 0.5, restitution = 0.1}
  end
  body{shape = "sphere", radius = 0.5, mass = 40, at = {-12, 0, 1.5}, velocity = {12, 0, 2}, friction = 0.4, restitution = 0.3}

  define_metric{name = "tower height", kind = "rigid", prop = "z", op = "max"}
  camera{yaw = 30, pitch = 20, distance = 0.8}
  light{yaw = 300, pitch = 55, ambient = 0.3, strength = 0.8, ground = true, grid = true}
  view{x = "x", y = "y", z = "z", color = "z", size = "size", shape = "shape", mode = "3d"}
end
