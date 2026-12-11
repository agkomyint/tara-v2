/**
 * Markdown as rows for the terminal: headings, paragraphs, lists, quotes, code, tables, rules, and bold, italic,
 * code and links inside text. It reads `marked`'s tokens (as Kest does) and draws them with ANSI. Words wrap at
 * spaces, styles never run across rows, and what the model wrote can never send the terminal a control code.
 */
import { marked } from "marked";

import { clean } from "../format.ts";
import { paint } from "./paint.ts";

type Token = {
  type: string;
  raw?: string;
  text?: string;
  href?: string;
  lang?: string;
  depth?: number;
  ordered?: boolean;
  start?: number | "";
  task?: boolean;
  checked?: boolean;
  loose?: boolean;
  tokens?: Token[];
  items?: Token[];
  header?: { text: string }[];
  rows?: { text: string }[][];
  align?: (string | null)[];
};
type Style = (text: string) => string;
type Piece = { text: string; style: Style };
/** A run of text with no space inside it. */
type Unit = { pieces: Piece[]; space: boolean };

const plain: Style = (text) => text;
const compose = (outer: Style, inner: Style): Style => (text) => outer(inner(text));
const width = (text: string) => Bun.stringWidth(text);
const widthOf = (unit: Unit) => unit.pieces.reduce((sum, piece) => sum + width(piece.text), 0);
const show = (pieces: Piece[]) => pieces.map((piece) => piece.style(piece.text)).join("");
const BREAK: unique symbol = Symbol("break");
/** A space at the end of a piece, to be kept for the piece that follows. */
const GAP: unique symbol = Symbol("gap");
type Item = Unit | typeof BREAK | typeof GAP;

/** Adds words to the units. A word right after another, with no space between, joins its unit. */
function words(units: Item[], text: string, style: Style) {
  const flat = clean(text).replace(/\s+/g, " ");
  let space = /^ /.test(flat) && units.length > 0;
  if (units.at(-1) === GAP) {
    units.pop();
    space = true;
  }
  for (const part of flat.split(/( )/)) {
    if (part === " ") {
      space = true;
      continue;
    }
    if (!part) continue;
    const last = units.at(-1);
    if (!space && last && last !== BREAK && last !== GAP) last.pieces.push({ text: part, style });
    else units.push({ pieces: [{ text: part, style }], space: space && units.length > 0 && units.at(-1) !== BREAK });
    space = false;
  }
  if (space && /\S/.test(flat)) units.push(GAP);
}

function inline(tokens: Token[], style: Style, units: Item[]) {
  for (const token of tokens) {
    switch (token.type) {
      case "strong":
        inline(token.tokens ?? [], compose(paint.bold, style), units);
        break;
      case "em":
        inline(token.tokens ?? [], compose(paint.italic, style), units);
        break;
      case "del":
        inline(token.tokens ?? [], compose(paint.strike, style), units);
        break;
      case "codespan":
        words(units, token.text ?? "", compose(paint.code, style));
        break;
      case "br":
        units.push(BREAK);
        break;
      case "link": {
        const label = token.tokens ?? [{ type: "text", text: token.text ?? "" }];
        inline(label, compose(paint.underline, compose(paint.accent, style)), units);
        // The address is shown when it says more than the words do.
        if (token.href && token.href !== token.text && !/^mailto:/.test(token.href)) words(units, ` (${token.href})`, compose(paint.dim, style));
        break;
      }
      case "image":
        words(units, `[image: ${token.text || token.href || ""}]`, paint.dim);
        break;
      default:
        if (token.tokens) inline(token.tokens, style, units);
        else words(units, token.text ?? token.raw ?? "", style);
    }
  }
}

/** Units into rows no wider than `max`. A run longer than a row is cut where the row ends. */
function fill(items: Item[], max: number): string[] {
  const units = items.filter((item): item is Unit | typeof BREAK => item !== GAP);
  const rows: string[] = [];
  let row: Piece[] = [];
  let used = 0;
  const flush = () => {
    rows.push(show(row));
    row = [];
    used = 0;
  };
  for (const unit of units) {
    if (unit === BREAK) {
      flush();
      continue;
    }
    const size = widthOf(unit);
    const gap = row.length && unit.space ? 1 : 0;
    if (row.length && used + gap + size > max) flush();
    if (size <= max) {
      if (row.length && unit.space) {
        row.push({ text: " ", style: plain });
        used += 1;
      }
      row.push(...unit.pieces);
      used += size;
      continue;
    }
    // Too long for any row: fill what is left, then whole rows.
    for (const piece of unit.pieces) {
      let rest = piece.text;
      while (rest) {
        let take = "";
        for (const char of rest) {
          if (used + width(take + char) > max) break;
          take += char;
        }
        if (!take) {
          flush();
          continue;
        }
        row.push({ text: take, style: piece.style });
        used += width(take);
        rest = rest.slice(take.length);
        if (rest) flush();
      }
    }
  }
  if (row.length || rows.length === 0) flush();
  return rows;
}

const paragraph = (tokens: Token[], max: number, style: Style = plain) => {
  const units: Item[] = [];
  inline(tokens, style, units);
  return fill(units, max);
};

const indent = (rows: string[], first: string, rest = " ".repeat(width(first))) => rows.map((row, at) => (at === 0 ? first : rest) + row);

/** Plain text cut to fit, with an ellipsis. */
function cut(text: string, max: number) {
  const flat = clean(text);
  if (width(flat) <= max) return flat;
  let out = "";
  for (const char of flat) {
    if (width(out + char) > max - 1) break;
    out += char;
  }
  return `${out}…`;
}

function code(token: Token, max: number): string[] {
  const language = clean(token.lang ?? "").split(/\s/)[0] ?? "";
  const rows: string[] = language ? [paint.dim(`  ${language}`)] : [];
  const room = Math.max(4, max - 4);
  for (const line of (token.text ?? "").replace(/\s+$/, "").split(/\r?\n/)) {
    const text = clean(line.replace(/\t/g, "  ")).replace(/ +$/, "");
    let rest = text;
    do {
      let take = "";
      for (const char of rest) {
        if (width(take + char) > room) break;
        take += char;
      }
      rows.push(`  ${paint.dim("│")} ${paint.code(take)}`);
      rest = rest.slice(take.length);
    } while (rest);
  }
  return rows;
}

function table(token: Token, max: number): string[] {
  const header = (token.header ?? []).map((cell) => cell.text);
  const body = (token.rows ?? []).map((row) => row.map((cell) => cell.text));
  const columns = header.length;
  if (columns === 0) return [];
  const size = Array.from({ length: columns }, (_, at) => Math.max(3, width(clean(header[at])), ...body.map((row) => width(clean(row[at] ?? "")))));
  // Wide tables give up their widest columns first.
  const room = max - (columns * 3 + 1);
  while (size.reduce((sum, each) => sum + each, 0) > room && Math.max(...size) > 4) size[size.indexOf(Math.max(...size))] -= 1;
  const line = (cells: string[], style: Style) =>
    `${paint.dim("│")}${cells.map((cell, at) => ` ${style(cut(cell ?? "", size[at]).padEnd(size[at] + (cell ? cut(cell, size[at]).length - width(cut(cell, size[at])) : 0)))} ${paint.dim("│")}`).join("")}`;
  const rule = (left: string, mid: string, right: string) => paint.dim(left + size.map((each) => "─".repeat(each + 2)).join(mid) + right);
  return [rule("┌", "┬", "┐"), line(header, paint.bold), rule("├", "┼", "┤"), ...body.map((row) => line(row, plain)), rule("└", "┴", "┘")];
}

function blocks(tokens: Token[], max: number, tight = false): string[] {
  const rows: string[] = [];
  const add = (more: string[]) => {
    if (more.length === 0) return;
    if (rows.length && !tight) rows.push("");
    rows.push(...more);
  };
  for (const token of tokens) {
    switch (token.type) {
      case "space":
        break;
      case "heading": {
        const depth = token.depth ?? 1;
        const mark = depth <= 2 ? "" : paint.dim(`${"#".repeat(depth)} `);
        const body = paragraph(token.tokens ?? [], max - width(mark), compose(paint.bold, paint.accent));
        add(indent(body, mark));
        if (depth === 1) rows.push(paint.dim("─".repeat(Math.min(max, Math.max(...body.map((row) => width(row.replace(/\x1b\[[0-9;]*m/g, ""))), 3)))));
        break;
      }
      case "paragraph":
      case "text":
        add(paragraph(token.tokens ?? [{ type: "text", text: token.text ?? "" }], max));
        break;
      case "code":
        add(code(token, max));
        break;
      case "blockquote":
        add(indent(blocks(token.tokens ?? [], max - 2), paint.dim("▎ ")));
        break;
      case "hr":
        add([paint.dim("─".repeat(Math.min(max, 40)))]);
        break;
      case "table":
        add(table(token, max));
        break;
      case "list": {
        const items = token.items ?? [];
        const start = typeof token.start === "number" ? token.start : 1;
        const marks = items.map((item, at) => (item.task ? (item.checked ? "[x] " : "[ ] ") : token.ordered ? `${start + at}. ` : "• "));
        const size = Math.max(...marks.map((mark) => mark.length), 2);
        const list: string[] = [];
        items.forEach((item, at) => {
          const inner = blocks(item.tokens ?? [], max - size, !token.loose);
          if (token.loose && at > 0) list.push("");
          list.push(...indent(inner.length ? inner : [""], paint.accent(marks[at].padEnd(size)), " ".repeat(size)));
        });
        add(list);
        break;
      }
      case "html":
        add(paragraph([{ type: "text", text: (token.text ?? token.raw ?? "").trim() }], max, paint.dim));
        break;
      default:
        add(paragraph([{ type: "text", text: token.text ?? token.raw ?? "" }], max));
    }
  }
  return rows;
}

const memo = new Map<string, string[]>();

/** Markdown as styled rows. The same text at the same width gives the same rows, so finished replies are drawn once. */
export function markdownRows(text: string, columns: number): string[] {
  const max = Math.max(8, columns);
  const key = `${max}\0${text}`;
  const known = memo.get(key);
  if (known) return known;
  let rows: string[];
  try {
    rows = blocks(marked.lexer(text) as Token[], max);
  } catch {
    // A parser failure never hides the words.
    rows = text.split(/\r?\n/).map((line) => clean(line));
  }
  if (memo.size > 300) memo.delete(memo.keys().next().value!);
  memo.set(key, rows);
  return rows;
}
