# Closing the gaps: what Taralab cannot model yet, in build order

Each phase ends with validation tests against known physics (as the flood and gas work did), an example, a Reference entry and a CHANGELOG line. Nothing is "done" without a test that checks a real number.

## Phase 0: engine gaps (small, unblock the rest)
- `grid{kind, nx, ny, nz, spacing, origin, props}`: bulk spawn. **Built.**
- Wrap-around worlds: distance across an edge for nearby-thing formulas (`world{size, wrap}`).
- `use("module")`: share Luau code between scripts.
- Text properties in rules (`set` with strings).

## Phase 1: rigid bodies and collisions (the most asked-for)
- Bodies with shape (sphere, box, convex hull), mass, inertia, position, orientation, velocity, spin, as a new `taralab-bodies` crate (core stays domain-neutral).
- Broad phase (spatial hash), narrow phase (sphere/box/convex), impulse-based contact solver with friction and restitution, joints (hinge, spring, rope), sleeping.
- Commands: `body{}`, `joint{}`, `force{}`, `body_metric{}`; bodies can be Things too (position and velocity readable by rules).
- Tests: energy kept in an elastic bounce, a ball rolls down a slope with a = g sin(theta)/(1 + I/mr^2), momentum kept in collisions, a pendulum period, a stack stays standing, restitution e measured.

## Phase 2: coupling (the biggest gap)
- Fire heats the air (things write heat into the gas grid; the gas temperature reaches things).
- Things in fluids: drag and buoyancy on bodies and people in water and air; people wading through a flood slow down by depth and speed.
- A shared "field" read by rules: `field("temperature", x, y, z)` and writes `deposit(...)`.
- Tests: heat in = heat out, a floating body at its Archimedes depth, a body in a flood is carried at the flow speed.

## Phase 3: more physics
- Soft bodies and cloth (position-based dynamics), then structural stress (beams, failure).
- 3D water (free surface already exists as particles; add pressure forces to bodies) and combustion (fuel, oxygen, heat release, soot).
- Heat conduction in solids; waves (sound, acoustics).

## Phase 3b: quantum and electromagnetism (grid solvers, new crates `taralab-quantum`, `taralab-em`)
- **Quantum:** the time-dependent Schrodinger equation for one particle in 1D and 2D (split-step Fourier, norm kept exactly), potentials from the script (`potential{well | barrier | harmonic | formula}`), wave packets (`packet{at, momentum, width}`), measurements (probability in a region, energy, position spread). Tests: norm kept to 1e-12, a free packet spreads as sigma(t) = sigma0 sqrt(1 + (hbar t / 2 m sigma0^2)^2), harmonic-oscillator ground state stays still with E = hbar omega / 2, tunnelling through a barrier matches the analytic transmission, a packet in a box revives.
- **Electromagnetism:** Maxwell's equations by FDTD (Yee grid) in 2D and 3D, in SI units: `em{size, cell}`, `source{point | plane wave, frequency}`, `material{box | ball, eps_r, mu_r, sigma}`, absorbing edges (PML), `em_metric{}` (field at a point, energy, Poynting flux). Plus static charges and currents as sources, and Lorentz force on bodies and particles. Tests: a pulse travels at c (within the grid's numerical dispersion), energy is kept in a closed box, a cavity resonates at its analytic frequency, reflection from a dielectric matches the Fresnel coefficient, a PML reflects under 1%.

## Phase 4: worlds
- People moving through buildings: navigation grid, collision avoidance, evacuation (social force model).
- Maps: load real terrain and buildings (heightmaps, GeoJSON) into floods and agents.
- Weather: a simple atmosphere layer (wind, rain, temperature).

## Phase 5: reach
- Python SDK, `.simtara` packages (share a world), HTTP API for things and rules, hosted compute.

## Not planned
Many-body quantum chemistry (needs dedicated codes) and general relativity.
