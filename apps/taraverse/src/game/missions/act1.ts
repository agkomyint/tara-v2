import { Vector3 } from "@babylonjs/core";
import type { Mission, MissionContext } from "../campaign";
import type { Palette } from "../character";
import { fixed, follow, head, offsetFrom, together, track } from "../cinema/director";
import { roadPath } from "../cinema/paths";
import { placeXZ } from "../places";
import { heightAt, nearestRoad, origin, type RoadHit } from "../terrain";

/**
 * ACT I · BEFORE THE FALL. Story outline: story.md section 7.
 *
 * Voice lines are optional: drop recordings in public/voice/a1/ named as in the `voice:` keys (m1_01.ogg ...)
 * and they play instead of the timed subtitles.
 */

const CHAPTER = "ACT I · BEFORE THE FALL";
const MAJOR = (r: { c: string }) => /^(trunk|primary|secondary)/.test(r.c);

const LANI: Palette = { skin: [0.62, 0.43, 0.3], hair: [0.05, 0.04, 0.04], shirt: [0.86, 0.43, 0.18], pants: [0.2, 0.23, 0.28], shoe: [0.15, 0.13, 0.12], pack: null };
const DEZ: Palette = { skin: [0.36, 0.24, 0.17], hair: [0.1, 0.09, 0.08], shirt: [0.32, 0.38, 0.44], pants: [0.17, 0.17, 0.19], shoe: [0.1, 0.1, 0.1], pack: [0.22, 0.22, 0.24] };

/** A frame on a road: map point plus along/right directions, with a helper giving local points beside it. */
function roadFrame(hit: RoadHit) {
  const d = { x: hit.dx, z: hit.dz };
  const r = { x: d.z, z: -d.x }; // right of the road direction
  /** Local point `along` metres down the road and `side` metres to its right, `up` above the ground. */
  const at = (along: number, side: number, up = 0) => {
    const x = hit.x + d.x * along + r.x * side - origin.x;
    const z = hit.z + d.z * along + r.z * side - origin.z;
    return new Vector3(x, heightAt(x, z) + up, z);
  };
  return { hit, d, r, at, yaw: Math.atan2(d.x, d.z) };
}

/** The Hilo road where the story opens: 260 m up the spawn road, past the cars parked along it. */
function openingRoad() {
  const hilo = placeXZ("hilo");
  let at = nearestRoad(hilo.x, hilo.z, 3000, MAJOR)!;
  let dir = { x: at.dx, z: at.dz };
  for (let walked = 0; walked < 260; walked += 20) {
    const prev = at;
    const next = nearestRoad(at.x + dir.x * 20, at.z + dir.z * 20, 30, (r) => r === prev.road) ?? nearestRoad(at.x + dir.x * 20, at.z + dir.z * 20, 30, MAJOR);
    if (!next) break;
    const s = next.dx * dir.x + next.dz * dir.z < 0 ? -1 : 1;
    dir = { x: next.dx * s, z: next.dz * s };
    at = next;
  }
  return roadFrame({ ...at, dx: dir.x, dz: dir.z });
}

/** Ben's eye line: the player capsule centre is 0.6 m above the feet, his eyes about 1.5 m. */
const benHead = (ctx: MissionContext) => () => ctx.player.pos.add(new Vector3(0, 0.9, 0));
const faceBen = (ctx: MissionContext, to: Vector3) => {
  const p = ctx.player.pos;
  ctx.player.mesh.rotation.y = Math.atan2(to.x - p.x, to.z - p.z);
};

async function morningRun(ctx: MissionContext): Promise<void> {
  const { cine, story, player } = ctx;
  cine.preload("a1/m1_n1", "a1/m1_n2", "a1/m1_n3", ...Array.from({ length: 9 }, (_, i) => `a1/m1_0${i + 1}`));
  await cine.begin();
  await cine.fadeOut(0);
  await cine.wait(0.3); // let the world re-centre on the new spot first
  const R = openingRoad();
  const ben = player.mesh;
  player.teleport(R.at(0, R.hit.half + 2.5, 1.2));
  ben.rotation.y = R.yaw + Math.PI; // looking down the road toward the town

  cine.music("calm");
  // ---- 1. Over black: the title.
  await cine.card("ACT I", "BEFORE THE FALL", 2.2);

  // ---- 2. Drone shot sweeping down to Ben while the narrator sets the scene.
  cine.camera("drone", track({ path: [R.at(-70, 45, 55), R.at(-30, 26, 22), R.at(-6, 11, 4.5)], look: benHead(ctx), secs: 11 }));
  cine.cut("drone");
  await together(
    cine.fadeIn(2.5),
    (async () => {
      await cine.wait(0.6);
      await cine.narrate("Hilo. The year 2300.", { voice: "a1/m1_n1" });
      await cine.narrate("Two hundred years after the seas came up, the island still feeds itself, powers itself, and guards itself.", { voice: "a1/m1_n2" });
      await cine.narrate("Mostly.", { voice: "a1/m1_n3", hold: 1.4 });
    })(),
  );

  // ---- 3. The radio wakes up: a close-up on Ben, a little hand-held.
  cine.camera("benClose", fixed({ pos: offsetFrom(ben, -1.0, 0.95, 3.6), look: offsetFrom(ben, 0, 0.7, 0), fov: 34 }));
  cine.cut("benClose");
  cine.handheld(0.12);
  await cine.say("DEZ", "Ben. You up? Tell me you're up.", { radio: true, voice: "a1/m1_01" });
  await cine.say("BEN", "I'm up, Dez.", { voice: "a1/m1_02" });
  await cine.say("DEZ", "Good. Lani's coming to get you. Don't let her take the scenic route.", { radio: true, voice: "a1/m1_03" });
  cine.handheld(0);

  // ---- 4. Lani's truck comes down the road toward Ben (from up ahead, in its own lane, across from him).
  const path = roadPath(R.hit.x + R.d.x * 150, R.hit.z + R.d.z * 150, -R.d.x, -R.d.z, 140, 10, 0.55);
  const start = path[0]!, second = path[1] ?? path[0]!;
  const truck = ctx.car("rangerover", start.x, start.z, Math.atan2(second.x - start.x, second.z - start.z), "#2f6b3a");
  const stopAt = R.at(-1, -(R.hit.half * 0.55));
  const arriving = cine.drive(truck, [...path.filter((p) => Vector3.Distance(p, start) < 135), stopAt], 48);

  cine.camera("truckSide", follow({ target: truck, offset: [-3.2, 1.3, 5.5], look: [0, 0.9, -1], lag: 0.15, fov: 40 }));
  cine.camera("roadWide", fixed({ pos: R.at(-9, R.hit.half + 6, 1.3), look: truck, fov: 38 }));
  cine.cut("truckSide");
  cine.sfx("whoosh", 0.5);
  await cine.wait(4.5);
  await cine.blend("roadWide", 2.2);
  await arriving;
  cine.sfx("door");

  // ---- 5. Lani gets out and crosses to Ben.
  const tp = truck.pos;
  const lani = ctx.npc("Lani", tp.x + R.r.x * 1.3, tp.z + R.r.z * 1.3, (R.yaw * 180) / Math.PI + 90, LANI);
  lani.lookAtPlayer = false;
  const meet = R.at(-0.3, R.hit.half + 1.0);
  cine.camera("cross", fixed({ pos: R.at(4.5, R.hit.half + 6.5, 1.5), look: () => lani.pos.add(new Vector3(0, 1.3, 0)), fov: 40 }));
  cine.cut("cross");
  faceBen(ctx, meet);
  await cine.walk(lani, meet);
  lani.snapFace(player.pos);
  lani.lookAt(player.pos);
  faceBen(ctx, lani.pos);

  // Over-the-shoulder pair for the conversation.
  cine.camera("onLani", fixed({ pos: offsetFrom(ben, 1.1, 1.0, -1.6), look: head(lani, 1.45), fov: 34 }));
  cine.camera("onBen", fixed({ pos: offsetFrom(lani, -1.1, 1.6, -1.6), look: benHead(ctx), fov: 34 }));
  cine.camera("two", fixed({ pos: R.at(-5.5, R.hit.half + 1.9, 1.3), look: () => Vector3.Center(lani.pos, player.pos).add(new Vector3(0, 1.1, 0)), fov: 36 }));

  cine.cut("onLani");
  lani.gesture("wave");
  await cine.say("LANI", "Morning, boss. You look like you slept in a drone bay.", { voice: "a1/m1_04" });
  lani.gesture("none");
  cine.cut("onBen");
  await cine.say("BEN", "Close. What's so urgent Dez is calling at five?", { voice: "a1/m1_05" });
  cine.cut("onLani");
  lani.gesture("talk");
  await cine.say("LANI", "He won't say it on an open channel. Just that the relay up on Mauna Kea is hearing something.", { voice: "a1/m1_06" });
  lani.gesture("shrug");
  await cine.say("LANI", "Something old.", { voice: "a1/m1_07", hold: 1.6 });
  lani.gesture("none");
  cine.cut("two");
  void cine.zoom(0.8, 4);
  await cine.say("DEZ", "A hundred and ten years old, to be exact. Pōhakuloa. Both of you. Now, please.", { radio: true, voice: "a1/m1_08" });
  cine.cut("onLani");
  lani.gesture("point");
  await cine.say("LANI", "You heard the man. Saddle Road, top of the hill. Try to keep up.", { voice: "a1/m1_09" });
  lani.gesture("none");
  lani.lookAt(null);

  // ---- 6. She walks back and drives off; the camera rides behind the truck, then hands back to the player.
  cine.camera("leave", fixed({ pos: offsetFrom(ben, 0.6, 1.0, -2.4), look: () => lani.pos.add(new Vector3(0, 1.2, 0)), fov: 40 }));
  void cine.blend("leave", 0.8);
  await cine.walk(lani, truck.viewPoint(-1.3, 0, 0)); // driver's door
  lani.root.setEnabled(false);
  cine.sfx("door");
  await cine.wait(0.5);
  const away = roadPath(R.hit.x - R.d.x * 2, R.hit.z - R.d.z * 2, -R.d.x, -R.d.z, 45, 10, 0.55);
  void cine.drive(truck, away, 40);
  cine.camera("chaseTruck", follow({ target: truck, offset: [0, 2.4, -8], look: [0, 1, 6], lag: 0.25 }));
  cine.cut("chaseTruck");
  await cine.wait(3.5);
  await cine.end({ blend: 1.6 });

  story.setObjective("Drive to Pōhakuloa base (take Saddle Road west)");
}

async function arrival(ctx: MissionContext): Promise<void> {
  const { cine, story, player } = ctx;
  const p = placeXZ("pohakuloa");
  const hit = nearestRoad(p.x, p.z, 2500, MAJOR) ?? nearestRoad(p.x, p.z, 2500);
  const base = hit ? roadFrame(hit) : null;
  const goal = base ? base.at(0, 0) : ctx.local(p.x, p.z);
  story.setObjective("Drive to Pōhakuloa base (take Saddle Road west)");
  cine.preload(...Array.from({ length: 7 }, (_, i) => `a1/m1_${i + 10}`));
  await story.reach(goal, 45);
  story.setObjective(null);

  // Arrived: Dez and Lani wait at the roadside by the truck.
  const B = roadFrame(nearestRoad(goal.x + origin.x, goal.z + origin.z, 200) ?? hit!);
  const dez = ctx.npc("Dez", 0, 0, 0, DEZ);
  const lani = ctx.npc("Lani", 0, 0, 0, LANI);
  const side = B.hit.half + 4;
  dez.root.position.copyFrom(B.at(2, side));
  lani.root.position.copyFrom(B.at(-1.5, side + 1));
  ctx.car("rangerover", B.at(-6, side + 1).x, B.at(-6, side + 1).z, B.yaw, "#2f6b3a");
  const ben = () => (ctx.vehicles.driven ? ctx.vehicles.driven.viewPos : player.pos).add(new Vector3(0, 0.9, 0));
  dez.snapFace(ben());
  lani.snapFace(ben());
  lani.gesture("cross");

  await cine.begin();
  cine.music("calm");
  cine.camera("establish", fixed({ pos: B.at(-25, side + 14, 7), look: () => Vector3.Center(dez.pos, lani.pos).add(new Vector3(0, 1, 0)), fov: 42 }));
  cine.camera("dez", fixed({ pos: offsetFrom(dez, 0.9, 1.5, 2.4), look: head(dez, 1.55), fov: 30 }));
  cine.camera("lani", fixed({ pos: offsetFrom(lani, -0.9, 1.5, 2.4), look: head(lani, 1.5), fov: 30 }));
  cine.camera("ots", fixed({ pos: B.at(0, side - 6, 2.2), look: () => dez.pos.add(new Vector3(0, 1.3, 0)), fov: 34 }));
  await cine.blend("establish", 2.5);
  cine.cut("dez");
  dez.gesture("talk");
  await cine.say("DEZ", "You made it. Lani's been here ten minutes, and she won't stop telling me.", { voice: "a1/m1_10" });
  dez.gesture("none");
  cine.cut("lani");
  await cine.say("LANI", "Eleven.", { voice: "a1/m1_11", hold: 1.3 });
  cine.cut("ots");
  dez.gesture("talk");
  await cine.say("DEZ", "At four fifty-two this morning the relay caught a carrier wave on a band nobody has used since the Exodus fleet left.", { voice: "a1/m1_12" });
  dez.gesture("none");
  await cine.say("BEN", "The Exodus fleet. That's a history lesson, Dez.", { voice: "a1/m1_13" });
  cine.camera("dezPush", fixed({ pos: offsetFrom(dez, 0.5, 1.5, 2.3), look: head(dez, 1.45), fov: 30 }));
  cine.cut("dez");
  void cine.blend("dezPush", 5, "out");
  cine.music("tense");
  await cine.say("DEZ", "It was. Then it started repeating our call sign back to us.", { voice: "a1/m1_14" });
  cine.sfx("sting");
  await cine.wait(1.2);
  cine.cut("lani");
  lani.gesture("none");
  await cine.say("LANI", "So who's calling?", { voice: "a1/m1_15" });
  cine.cut("dez");
  dez.gesture("shrug");
  await cine.say("DEZ", "That's what you two are going to find out. Tonight. Up the mountain.", { voice: "a1/m1_16" });
  dez.gesture("none");
  await cine.fadeOut(1.2);
  await cine.card("MORNING RUN", "COMPLETE", 1.6);
  cine.cut("establish");
  await together(cine.fadeIn(1), cine.end({ blend: 1.2 }));
  cine.music("calm");
}

export const ACT_1: Mission[] = [
  {
    id: "a1-morning-run",
    chapter: CHAPTER,
    title: "1 · Morning Run: Hilo",
    map: () => {
      const R = openingRoad();
      return { x: R.hit.x + R.r.x * 7, z: R.hit.z + R.r.z * 7 };
    },
    run: morningRun,
  },
  {
    id: "a1-morning-run-base",
    chapter: CHAPTER,
    title: "1 · Morning Run: Pōhakuloa",
    map: () => {
      // Testing straight from F2: start on Saddle Road a little east of the base.
      const p = placeXZ("pohakuloa");
      const hit = nearestRoad(p.x + 600, p.z, 2500, MAJOR) ?? nearestRoad(p.x + 600, p.z, 2500);
      return hit ? { x: hit.x, z: hit.z } : { x: p.x + 600, z: p.z };
    },
    run: arrival,
  },
];
