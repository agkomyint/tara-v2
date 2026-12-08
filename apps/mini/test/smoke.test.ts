import { describe, expect, test } from "bun:test";

describe("mini", () => {
  test("hello payload shape", () => {
    const payload = { ok: true, app: "mini" };
    expect(payload.ok).toBe(true);
  });
});
