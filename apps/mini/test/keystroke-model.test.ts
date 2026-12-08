import { describe, expect, test } from "bun:test";
import {
  FEATURE_NAMES,
  SessionRecorder,
  emptySession,
  extractFeatures,
} from "../lib/keystroke/features";
import { evaluate, fitModel, predictProba, stratifiedSplit } from "../lib/keystroke/model";
import { seedDataset, synthMobileBot, synthPastedAI } from "../lib/keystroke/synth";
import { mulberry32 } from "../lib/keystroke/model";

describe("keystroke behavior model", () => {
  test("feature vector matches declared names", () => {
    expect(extractFeatures(emptySession())).toHaveLength(FEATURE_NAMES.length);
    expect(FEATURE_NAMES).toContain("paste_fraction");
    expect(FEATURE_NAMES).toContain("saw_touch");
    expect(FEATURE_NAMES).toContain("saw_mouse");
  });

  test("pasted-AI sessions look pasted", () => {
    const rng = mulberry32(3);
    const f = extractFeatures(synthPastedAI(rng));
    const pasteIdx = FEATURE_NAMES.indexOf("paste_fraction");
    expect(f[pasteIdx]).toBeGreaterThan(0.5);
  });

  test("mobile driver fill has no human input events", () => {
    const rng = mulberry32(4);
    const f = extractFeatures(synthMobileBot(rng));
    expect(f[FEATURE_NAMES.indexOf("n_mouse_moves")]).toBe(0);
    expect(f[FEATURE_NAMES.indexOf("saw_touch")]).toBe(0);
    expect(f[FEATURE_NAMES.indexOf("saw_mouse")]).toBe(0);
  });

  test("recorder observes keyboard + touch + hidden input", () => {
    const r = new SessionRecorder();
    r.keydown("h", "KeyH", true, 1000);
    r.keyup("KeyH", 1080);
    r.typedInsert(1, 1100);
    r.keydown("i", "KeyI", true, 1200);
    r.keyup("KeyI", 1290);
    r.typedInsert(1, 1300);
    r.touchStartTap(7, 1400);
    r.touchEndTap(7, 1490);
    r.touchMove(10, 20, 1500);
    r.scroll();
    r.pastedInsert(50, 1600, true);
    const s = r.snapshot();
    expect(s.typedChars).toBe(2);
    expect(s.pastedChars).toBe(50);
    expect(s.hiddenInserts).toBe(1);
    expect(s.tapDwellsMs).toEqual([90]);
    expect(s.scrollGestures).toBe(1);
    expect(s.sawTouch).toBe(true);
  });

  test("trained model separates humans from bots", () => {
    const sessions = seedDataset(7);
    const y = sessions.map((s) => (s.label === "human" ? 1 : 0));
    const { train, test } = stratifiedSplit(sessions, y, 0.25, 11);
    const model = fitModel(
      train.map((s) => extractFeatures(s.data)),
      train.map((s) => (s.label === "human" ? 1 : 0)),
      11,
    );
    const ev = evaluate(
      model,
      test.map((s) => extractFeatures(s.data)),
      test.map((s) => (s.label === "human" ? 1 : 0)),
    );
    expect(ev.accuracy).toBeGreaterThanOrEqual(0.9);
  });

  test("training is deterministic", () => {
    const sessions = seedDataset(9).slice(0, 40);
    const X = sessions.map((s) => extractFeatures(s.data));
    const y = sessions.map((s) => (s.label === "human" ? 1 : 0));
    const a = fitModel(X, y, 11);
    const b = fitModel(X, y, 11);
    expect(a.weights).toEqual(b.weights);
    expect(a.bias).toBe(b.bias);
    const p = predictProba(a, X[0]);
    expect(p).toBeGreaterThanOrEqual(0);
    expect(p).toBeLessThanOrEqual(1);
  });
});
