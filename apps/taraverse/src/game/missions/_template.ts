/**
 * Copy this file to start a new chapter (e.g. chapter-1.ts), then add it to MISSIONS in index.ts.
 * Nothing here is part of the game until it is listed there.
 *
 * Story tools (ctx.story):
 *   say([{ who, text }, ...])        dialogue lines; the player presses Enter / click to advance; movement locked
 *   titleCard(title, subtitle, ms?)  full-screen card that fades in and out
 *   setObjective(text | null)        objective text at the top of the screen (shows the distance while reaching)
 *   reach(pos, radius, beam?)        waits until the player gets there (a light beam marks the spot)
 *   useAt(pos, radius, prompt)       waits until the player presses E near pos ("E — prompt")
 * Also: ctx.player (teleport, pos, camera), ctx.scene, and ctx.npc(...) for characters that only exist during the mission.
 *
 * Test any mission directly: F2 in game, or open the game with #cp=<mission id>.
 */
import { Vector3 } from "@babylonjs/core";
import type { Mission } from "../campaign";
import { heightAt } from "../terrain";

/** A point on the ground. */
const at = (x: number, z: number) => new Vector3(x, heightAt(x, z), z);

export const CHAPTER_TEMPLATE: Mission[] = [
  {
    id: "example-arrival",
    chapter: "CHAPTER 1 · EXAMPLE",
    title: "Arrive at the meeting point",
    at: at(95, 0),
    cam: { alpha: Math.PI, radius: 9 },
    run: async ({ story }) => {
      await story.titleCard("CHAPTER 1", "AN EXAMPLE MISSION");
      story.setObjective("Walk to the meeting point");
      await story.reach(at(120, 20), 4);
      story.setObjective(null);
    },
  },
  {
    id: "example-talk",
    chapter: "CHAPTER 1 · EXAMPLE",
    title: "Talk to the stranger",
    at: at(118, 18),
    run: async ({ story, npc }) => {
      const stranger = npc("Stranger", 124, 24, 200, { skin: [0.8, 0.6, 0.45], hair: [0.1, 0.08, 0.07], shirt: [0.3, 0.4, 0.6], pants: [0.2, 0.2, 0.25], pack: null });
      story.setObjective("Talk to the stranger");
      await story.useAt(stranger.pos, 3, "talk");
      await story.say([
        { who: "STRANGER", text: "You made it." },
        { who: "YOU", text: "Barely." },
      ]);
      story.setObjective(null);
    },
  },
];
