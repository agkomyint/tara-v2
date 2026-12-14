import { describe, expect, test } from "bun:test";

import { parseView } from "@/lib/orbit/apps";
import { changesReviews, lines, stars } from "@/lib/reviews/client";
import { notMovedPages } from "@/lib/workspace-nav";
import { createPanelStore } from "@/stores/panel-store";

describe("Reviews", () => {
  test("points are one a line, and stars round to whole ones", () => {
    expect(lines(" quiet \n\n clean ")).toEqual(["quiet", "clean"]);
    expect(stars(3.6)).toBe("★★★★☆");
  });

  test("Tara changing one adds the tab without taking over, and showing it opens that thing", () => {
    expect([changesReviews("post_review"), changesReviews("report_review"), changesReviews("search_reviews")]).toEqual([true, true, false]);
    const store = createPanelStore(() => undefined, () => undefined);
    store.getState().launch("notes");
    store.getState().appChanged("reviews");
    expect(store.getState()).toMatchObject({ active: "notes", tabs: ["notes", "reviews"], changed: 1 });
    store.getState().home();
    store.getState().reveal({ app: "reviews", id: "food-sakura" }, true);
    expect(store.getState()).toMatchObject({ active: "reviews", item: "food-sakura", open: true });
    // A taken-down review has no page: the person's own list is shown.
    store.getState().home();
    store.getState().reveal({ app: "reviews", id: "" }, true);
    expect(store.getState().item).toBe("");
    expect(parseView({ tabs: ["reviews"], active: "reviews", item: "" }).item).toBe("");
    expect(parseView({ item: "x".repeat(121) }).item).toBeNull();
  });

  test("its old address still answers", () => {
    expect(notMovedPages.map((entry) => entry.href)).toContain("/reviews");
  });
});
