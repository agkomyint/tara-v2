import { describe, expect, test } from "bun:test";

import { groupLevel, NOISE_GROUPS, shortName, sigmoid, smoothInto, topLabels } from "@/lib/noise";

describe("noise helpers", () => {
  test("sigmoid maps logits to probabilities", () => {
    expect(sigmoid(0)).toBeCloseTo(0.5, 5);
    expect(sigmoid(100)).toBeGreaterThan(0.99);
    expect(sigmoid(-100)).toBeLessThan(0.01);
  });

  test("smoothing blends toward the new scores", () => {
    const current = new Float32Array([0, 0]);
    smoothInto(current, [1, 0.5]);
    expect(current[0]).toBeCloseTo(0.6, 5);
    expect(current[1]).toBeCloseTo(0.3, 5);
  });

  test("top labels are the best above the threshold", () => {
    const labels = ["Dog_bark, dog", "Siren_wail, siren", "Silence, quiet"];
    const found = topLabels([0.1, 0.9, 0.2], labels, 8, 0.25);
    expect(found).toEqual([{ label: "Siren wail", pct: 90 }]);
  });

  test("names are shortened for display", () => {
    expect(shortName("Gunshot_gunfire, explosion")).toBe("Gunshot gunfire");
  });

  test("safety groups match their sounds", () => {
    const labels = ["Police car (siren), emergency vehicle", "Gentle rain, water"];
    const smoothed = [0.8, 0.1];
    const alarm = NOISE_GROUPS.find((group) => group.label.startsWith("🚨"))!;
    expect(groupLevel(smoothed, labels, alarm.test)).toBeCloseTo(0.8, 5);
  });
});
