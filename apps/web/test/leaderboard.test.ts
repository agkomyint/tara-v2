import { describe, expect, test } from "bun:test";

import { parseView } from "@/lib/orbit/apps";
import { changesLeaderboard } from "@/lib/leaderboard/client";
import { notMovedPages } from "@/lib/workspace-nav";
import { createPanelStore } from "@/stores/panel-store";

describe("Leaderboard", () => {
  test("it opens in Orbit when Tara changes how the person is named", () => {
    expect([changesLeaderboard("set_leaderboard_name"), changesLeaderboard("read_leaderboard")]).toEqual([true, false]);
    const store = createPanelStore(() => undefined, () => undefined);
    store.getState().reveal({ app: "leaderboard", id: "" }, true);
    expect(store.getState()).toMatchObject({ active: "leaderboard", open: true });
    expect(parseView({ tabs: ["leaderboard"], active: "leaderboard" }).active).toBe("leaderboard");
  });

  test("its old address still answers", () => {
    expect(notMovedPages.map((entry) => entry.href)).toContain("/leaderboard");
  });
});
