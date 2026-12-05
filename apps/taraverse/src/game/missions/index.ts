import type { Mission } from "../campaign";
import { ACT_1 } from "./act1";

/**
 * The whole story, in play order. Write each chapter in its own file (see _template.ts), then add it here:
 *
 *   import { CHAPTER_1 } from "./chapter-1";
 *   export const MISSIONS: Mission[] = [...CHAPTER_1, ...CHAPTER_2];
 *
 * While this list is empty the game opens in free roam and the F2 story menu says there are no missions yet.
 */
export const MISSIONS: Mission[] = [...ACT_1];
