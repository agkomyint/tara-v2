import { describe, expect, test } from "bun:test";

import { fit, inputRows } from "../src/chat/app.ts";
import * as edit from "../src/chat/editor.ts";
import { parseKeys } from "../src/chat/keys.ts";
import { wrap } from "../src/chat/layout.ts";

describe("keys", () => {
  test("letters, enter, arrows and control keys", () => {
    expect(parseKeys("a\r\x1b[A\x03")).toEqual([
      { name: "char", text: "a" },
      { name: "enter" },
      { name: "up", ctrl: false, alt: false },
      { name: "c", ctrl: true },
    ]);
  });
  test("a paste arrives whole", () => {
    expect(parseKeys("\x1b[200~one\r\ntwo\x1b[201~")).toEqual([{ name: "paste", text: "one\ntwo" }]);
  });
  test("alt+enter and a lone escape", () => {
    expect(parseKeys("\x1b\r")).toEqual([{ name: "enter", alt: true }]);
    expect(parseKeys("\x1b")).toEqual([{ name: "escape" }]);
  });
});

describe("editor", () => {
  test("insert, move and delete", () => {
    let box = edit.insert(edit.empty, "hello world");
    box = edit.deleteWord(box);
    expect(box.text).toBe("hello ");
    box = edit.home(edit.insert(box, "x"));
    expect(box.cursor).toBe(0);
  });
  test("up and down stop at the first and last line", () => {
    const box = { text: "ab\ncd", cursor: 4 };
    expect(edit.vertical(box, -1)?.cursor).toBe(1);
    expect(edit.vertical(box, 1)).toBeNull();
  });
  test("a character made of two code units is one step", () => {
    expect(edit.backspace(edit.insert(edit.empty, "a😀")).text).toBe("a");
  });
});

describe("layout", () => {
  test("wraps at words and never past the width", () => {
    expect(wrap("one two three four", 9)).toEqual(["one two", "three", "four"]);
    for (const row of wrap("x".repeat(25), 10)) expect(row.length).toBeLessThanOrEqual(10);
  });
  test("control characters from others never reach the screen", () => {
    expect(wrap("hi\u001b[2Jthere", 40).join("")).not.toContain("\u001b");
  });
  test("fit cuts with an ellipsis", () => {
    expect(fit("abcdef", 4)).toBe("abc…");
    expect(fit("abc", 4)).toBe("abc");
  });
  test("the cursor sits where the text ends, and after a break", () => {
    expect(inputRows({ text: "hi", cursor: 2 }, 20)).toMatchObject({ row: 0, col: 4 });
    expect(inputRows({ text: "a\nb", cursor: 3 }, 20)).toMatchObject({ row: 1, col: 3 });
    expect(inputRows({ text: "abcdefgh", cursor: 8 }, 6).rows.length).toBe(2);
  });
});

import { markdownRows } from "../src/chat/markdown.ts";
import { dollars, usageRows } from "../src/usage.ts";

const strip = (rows: string[]) => rows.map((row) => row.replace(/\x1b\[[0-9;]*m/g, ""));

describe("markdown", () => {
  test("keeps spaces around styled words and wraps at the width", () => {
    const rows = strip(markdownRows("Some **bold** and `code` here", 80));
    expect(rows).toEqual(["Some bold and code here"]);
    for (const row of strip(markdownRows("word ".repeat(30), 20))) expect(Bun.stringWidth(row)).toBeLessThanOrEqual(20);
  });
  test("lists, nested lists, quotes and rules", () => {
    expect(strip(markdownRows("- one\n- two\n  - deep\n\n> quoted\n\n---", 40))).toEqual(["• one", "• two", "  • deep", "", "▎ quoted", "", "─".repeat(40)]);
  });
  test("code is never wrapped into prose and never lost", () => {
    const rows = strip(markdownRows("```ts\nconst a = 1;\n```", 40));
    expect(rows).toEqual(["  ts", "  │ const a = 1;"]);
  });
  test("a table keeps its columns inside the width", () => {
    for (const row of strip(markdownRows("| a | b |\n|---|---|\n| one | " + "x".repeat(60) + " |", 30))) expect(Bun.stringWidth(row)).toBeLessThanOrEqual(30);
  });
  test("what a model writes cannot drive the terminal", () => {
    expect(markdownRows("hi \u001b[2J **there**\u0007", 40).join("").replace(/\x1b\[[0-9;]*m/g, "")).not.toContain("\u001b");
  });
  test("the same text twice is the same rows", () => {
    expect(markdownRows("# a", 20)).toBe(markdownRows("# a", 20));
  });
});

describe("usage", () => {
  test("amounts are whole units: 1,000 is $1", () => {
    expect(dollars(1000)).toBe("$1.00");
    expect(dollars(5)).toBe("$0.0050");
    expect(dollars(12345)).toBe("$12.35");
  });
  test("shows credit, the window and each model", () => {
    const rows = usageRows(
      { paid: 2500, free: 0, free_limit: 0, free_resets_in: null },
      { days: 7, ai: { requests: 3, failed: 1, input_tokens: 1000, output_tokens: 200, reasoning_tokens: 0, cost: 40 }, daily: [{ day: "2026-12-11", requests: 3, cost: 40 }], models: [{ model: "kimi", requests: 3, input_tokens: 1000, output_tokens: 200, cost: 40 }], credit: { added: 0, spent: 40 } },
    ).join("\n");
    expect(rows).toContain("$2.50");
    expect(rows).toContain("kimi");
    expect(rows).toContain("(1 failed)");
    expect(rows).toContain("2026-12-11");
  });
});
