import { describe, expect, test } from "bun:test";

import { changesCalendar, handles } from "@/lib/calendar/client";
import { atLocal, byDay, dayKey, defaultStart, monthGrid } from "@/lib/calendar/grid";
import { parseView } from "@/lib/orbit/apps";
import { createPanelStore } from "@/stores/panel-store";

describe("Calendar", () => {
  test("a month is six weeks from a Monday", () => {
    const grid = monthGrid(new Date(2026, 11, 15));
    expect(grid).toHaveLength(42);
    expect([dayKey(grid[0]), grid[0].getDay()]).toEqual(["2026-11-30", 1]);
  });

  test("something ending at midnight stays on its own day", () => {
    const at = (day: number, hour: number) => new Date(2026, 11, day, hour).toISOString();
    expect([...byDay([{ startsAt: at(5, 23), endsAt: at(6, 0) }]).keys()]).toEqual(["2026-12-05"]);
    expect([...byDay([{ startsAt: at(5, 23), endsAt: at(6, 1) }]).keys()]).toEqual(["2026-12-05", "2026-12-06"]);
  });

  test("a day and time are refused unless both are whole", () => {
    expect(atLocal("2026-12-05", "09:30")?.getHours()).toBe(9);
    expect(atLocal("2026-12-05", "9:30")).toBeNull();
    expect(atLocal("", "09:30")).toBeNull();
    expect(defaultStart("2026-12-07", new Date(2026, 11, 5, 10))).toBe("09:00");
    expect(defaultStart("2026-12-05", new Date(2026, 11, 5, 10, 10))).toBe("10:30");
  });

  test("handles are read however they are typed", () => {
    expect(handles("@Alice, bob  @alice,")).toEqual(["alice", "bob"]);
    expect(handles(" ")).toEqual([]);
  });

  test("Tara changing it adds the tab without taking over, and showing it opens it", () => {
    expect([changesCalendar("add_task"), changesCalendar("plan_day"), changesCalendar("list_calendar")]).toEqual([true, false, false]);
    const store = createPanelStore(() => undefined, () => undefined);
    store.getState().launch("notes");
    store.getState().appChanged("calendar");
    expect(store.getState()).toMatchObject({ active: "notes", tabs: ["notes", "calendar"], changed: 1 });
    store.getState().reveal({ app: "calendar", id: "" }, true);
    expect(store.getState()).toMatchObject({ active: "notes" });
    store.getState().home();
    store.getState().reveal({ app: "calendar", id: "" }, true);
    expect(store.getState()).toMatchObject({ active: "calendar", open: true });
    expect(parseView({ tabs: ["calendar"], active: "calendar" }).active).toBe("calendar");
  });
});
