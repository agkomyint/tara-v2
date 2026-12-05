import { describe, expect, test } from "bun:test";

import { APP_IDS, searchApps } from "@/lib/orbit/apps";

describe("Orbit search", () => {
  test("an empty search shows every app", () => {
    expect(searchApps("  ")).toEqual(APP_IDS);
  });

  test("finds by name or description, whatever the case", () => {
    expect(searchApps("PAINT")).toEqual(["paint"]);
    expect(searchApps("jot")).toEqual(["notes"]);
  });

  test("a match by name comes before a match by description", () => {
    expect(searchApps("pictures")[0]).toBe("pictures");
  });

  test("nothing matches nonsense", () => {
    expect(searchApps("zzzz")).toEqual([]);
  });
});
