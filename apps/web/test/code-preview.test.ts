import { describe, expect, test } from "bun:test";

import { portOf } from "@/components/panel/code-preview";

describe("portOf", () => {
  test("takes only a usable port", () => {
    expect(portOf("3000")).toBe(3000);
    expect(portOf(" 8080 ")).toBe(8080);
    expect(portOf("80")).toBeUndefined();
    expect(portOf("70000")).toBeUndefined();
    expect(portOf("abc")).toBeUndefined();
    expect(portOf("")).toBeUndefined();
  });
});
