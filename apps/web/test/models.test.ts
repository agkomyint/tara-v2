import { describe, expect, test } from "bun:test";

import { cacheModels, cachedModels, groupByMaker } from "@/lib/chat/models";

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

  test("the cached list round-trips and rubbish is dropped", () => {
    let saved: string | null = null;
    const storage = { getItem: () => saved, setItem: (_key: string, value: string) => { saved = value; } };
    cacheModels([{ id: "a", owned_by: "Alpha", efforts: ["high"] }], storage);
    expect(cachedModels(storage)).toEqual([{ id: "a", owned_by: "Alpha", efforts: ["high"] }]);
    saved = JSON.stringify([{ id: "a" }, "nope"]);
    expect(cachedModels(storage)).toEqual([]);
    saved = "nonsense";
    expect(cachedModels(storage)).toEqual([]);
  });
});
