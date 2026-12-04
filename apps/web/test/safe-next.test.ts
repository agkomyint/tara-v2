import { expect, test } from "bun:test";

import { safeNext } from "../lib/safe-next";

test("only a path on this site is followed after sign-in", () => {
  expect(safeNext("/book/someone?x=1")).toBe("/book/someone?x=1");
  for (const bad of ["https://evil.example", "//evil.example", "/\\evil.example", "/\n//evil.example", "javascript:alert(1)", undefined, ["/a"]]) {
    expect(safeNext(bad)).toBe("/chat");
  }
});
