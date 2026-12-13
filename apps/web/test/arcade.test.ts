import { describe, expect, test } from "bun:test";
import { readFile } from "node:fs/promises";

import { bit, buttonFor, HEIGHT, WIDTH } from "../lib/arcade/ring";

describe("arcade", () => {
  test("keys map to the seven buttons as on RingOS", () => {
    expect(buttonFor("ArrowLeft")).toBe("left");
    expect(buttonFor("Space")).toBe("a");
    expect(buttonFor("ShiftLeft")).toBe("b");
    expect(buttonFor("Enter")).toBe("start");
    expect(buttonFor("KeyQ")).toBeNull();
    expect(bit("left")).toBe(1);
    expect(bit("start")).toBe(64);
  });

  test("the shipped engine has its games and draws frames", async () => {
    const bytes = await readFile(new URL("../public/arcade/ringweb.wasm", import.meta.url));
    const { instance } = await WebAssembly.instantiate(bytes, {});
    const x = instance.exports as unknown as {
      memory: WebAssembly.Memory; count(): number; start(i: number, s: number, n: number): number;
      tick(h: number, p: number, n: number): number; screen(): number;
    };
    expect(x.count()).toBeGreaterThanOrEqual(10);
    for (let game = 0; game < x.count(); game++) {
      expect(x.start(game, 7, 0)).toBe(1);
      for (let f = 0; f < 30; f++) expect([0, 1]).toContain(x.tick(0, 0, f * 16.7));
    }
    const picture = new Uint8Array(x.memory.buffer, x.screen(), WIDTH * HEIGHT * 4);
    expect(picture.some((v, i) => i % 4 !== 3 && v !== 0)).toBe(true);
  });
});
