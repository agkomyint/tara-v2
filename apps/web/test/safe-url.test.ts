import { describe, expect, test } from "bun:test";

import { safeHttpUrl } from "@/lib/safe-url";

describe("safeHttpUrl", () => {
  test("lets web links through and refuses anything that runs code", () => {
    expect(safeHttpUrl("https://example.com/a?b=1")).toBe("https://example.com/a?b=1");
    expect(safeHttpUrl("http://example.com/")).toBe("http://example.com/");
    expect(safeHttpUrl("javascript:alert(1)")).toBeUndefined();
    expect(safeHttpUrl("data:text/html,<b>x</b>")).toBeUndefined();
    expect(safeHttpUrl("//example.com")).toBeUndefined();
    expect(safeHttpUrl(null)).toBeUndefined();
  });
});
