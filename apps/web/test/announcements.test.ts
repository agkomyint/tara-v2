import { expect, test } from "bun:test";

import { ends } from "../lib/announcements/client";

test("reads the end of an announcement as Postgres writes it", () => {
  expect(ends("2026-12-13 14:00:00.123+00")).toBe(Date.UTC(2026, 11, 13, 14, 0, 0, 123));
  expect(ends("2026-12-13 14:00:00+05:30")).toBe(Date.UTC(2026, 11, 13, 8, 30));
  expect(Number.isNaN(ends("soon"))).toBe(true);
});
