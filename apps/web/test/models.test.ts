import { describe, expect, test } from "bun:test";

import { groupByMaker } from "@/lib/chat/models";

describe("model picker data", () => {
  test("groups by maker in alphabetical order, with a bucket for models with no maker", () => {
    const groups = groupByMaker([
      { id: "z", owned_by: "Beta" },
      { id: "y", owned_by: "" },
      { id: "a", owned_by: "Beta" },
      { id: "m", owned_by: "Alpha" },
    ]);
    expect(groups.map((group) => group.maker)).toEqual(["Alpha", "Beta", "Other"]);
    expect(groups[1].models.map((model) => model.id)).toEqual(["a", "z"]);
  });
});
