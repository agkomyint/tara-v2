/** What the chat looks like as rows of text. Pure: width and data in, rows out. */
import { replyParts, seconds, toolLabel, type ChatAsk, type ChatView, type ThreadStyle } from "@tara/sdk";

import { clean } from "../format.ts";
import { markdownRows } from "./markdown.ts";
import { paint } from "./paint.ts";

export const width = (text: string) => Bun.stringWidth(text);

/** Cuts plain text to fit a number of columns. */
export function fit(text: string, columns: number): string {
  if (width(text) <= columns) return text;
  let out = "";
  for (const char of text) {
    if (width(out + char + "…") > columns) break;
    out += char;
  }
  return `${out}…`;
}

/** Breaks text into rows no wider than `columns`, at spaces where it can. Control characters are removed first. */
export function wrap(text: string, columns: number): string[] {
  const max = Math.max(1, columns);
  const rows: string[] = [];
  for (const paragraph of text.split(/\r?\n/)) {
    const line = clean(paragraph).replace(/\s+$/, "");
    if (!line) {
      rows.push("");
      continue;
    }
    // Leading spaces (lists, code) are kept.
    const indent = /^ */.exec(line)![0];
    let current = indent;
    for (const word of line.slice(indent.length).split(/ +/)) {
      if (!word) continue;
      const glue = current.trim() ? " " : "";
      if (width(current + glue + word) <= max) {
        current += glue + word;
        continue;
      }
      if (current.trim()) rows.push(current);
      current = "";
      let rest = word;
      while (width(rest) > max) {
        let cut = "";
        for (const char of rest) {
          if (width(cut + char) > max) break;
          cut += char;
        }
        if (!cut) break;
        rows.push(cut);
        rest = rest.slice(cut.length);
      }
      current = rest;
    }
    rows.push(current);
  }
  return rows;
}

/** Indents each wrapped row; the first gets `first` instead. */
const block = (text: string, columns: number, first: string, rest = " ".repeat(width(first)), style: (row: string) => string = (row) => row) =>
  wrap(text, columns - width(first)).map((row, at) => (at === 0 ? first : rest) + style(row));

const short = (text: string, length: number) => {
  const flat = clean(text).replace(/\s+/g, " ").trim();
  return flat.length > length ? `${flat.slice(0, length - 1)}…` : flat;
};

/** The one thing worth showing of a call's arguments: its first string value, or the JSON start. */
export function argsLine(json: string, length = 70): string {
  try {
    const value = JSON.parse(json) as unknown;
    if (value && typeof value === "object") {
      const first = Object.values(value as Record<string, unknown>).find((item) => typeof item === "string");
      if (typeof first === "string") return short(first, length);
    }
  } catch {
    /* the model may not have written JSON */
  }
  return short(json, length);
}

export type LiveStep = { call: string; name: string; state: "running" | "done" | "failed"; arguments?: string; ms?: number };
export type Live = { text: string; reasoning: string; steps: LiveStep[] };

const stepRow = (name: string, args: string | undefined, state: LiveStep["state"], ms: number | undefined, spin: string) => {
  const mark = state === "running" ? paint.warn(spin) : state === "done" ? paint.good("✓") : paint.bad("✗");
  const took = ms !== undefined ? paint.dim(` ${seconds(ms)}`) : "";
  return `  ${mark} ${paint.dim(toolLabel(name))}${args ? paint.dim(` ${argsLine(args)}`) : ""}${took}`;
};

/** The whole transcript: saved messages, then the reply being made. */
export function transcript(view: ChatView | null, style: ThreadStyle, columns: number, live: Live | null, spin: string): string[] {
  const rows: string[] = [];
  const messages = view?.messages ?? [];
  messages.forEach((message, at) => {
    rows.push("");
    if (message.role === "user") {
      rows.push(...block(message.text, columns, paint.accent("› "), "  ", paint.bold));
      return;
    }
    const parts = replyParts(view!, at, style);
    if (parts.reasoning) {
      const { text, open } = parts.reasoning;
      if (open) rows.push(...block(text, columns, "  ", "  ", (row) => paint.dim(paint.italic(row))));
      else rows.push(`  ${paint.dim("reasoning (folded)")}`);
    }
    if (message.text.trim()) rows.push(...markdownRows(message.text, columns));
    if (parts.tools?.calls) {
      for (const call of parts.tools.calls) {
        const state: LiveStep["state"] = call.ok === false ? "failed" : "done";
        const ms = call.started_at && call.finished_at ? Date.parse(call.finished_at) - Date.parse(call.started_at) : undefined;
        rows.push(stepRow(call.name, call.arguments, state, Number.isFinite(ms) ? ms : undefined, spin));
      }
    } else if (parts.tools) rows.push(`  ${paint.dim(`used ${parts.tools.names.map(clean).join(", ")}`)}`);
    if (parts.agents) {
      for (const agent of view!.turns.find((turn) => turn.id === message.turn)?.agents ?? []) {
        rows.push(`  ${paint.dim(`subagent (${agent.status}): ${short(agent.task ?? "task", 60)}`)}`);
      }
    }
    if (parts.meta.length) rows.push(`  ${paint.dim(parts.meta.map(clean).join(" · "))}`);
  });
  if (live) {
    rows.push("");
    if (live.reasoning.trim()) {
      if (style.reasoning === "open") rows.push(...block(live.reasoning.trim(), columns, "  ", "  ", (row) => paint.dim(paint.italic(row))));
      else if (style.reasoning === "collapsed") rows.push(`  ${paint.dim(`${spin} thinking…`)}`);
    }
    if (style.tools !== "off") for (const step of live.steps) rows.push(stepRow(step.name, step.arguments, step.state, step.ms, spin));
    if (live.text.trim()) rows.push(...markdownRows(live.text, columns));
    else if (!live.steps.some((step) => step.state === "running") && !live.reasoning.trim()) rows.push(`  ${paint.dim(`${spin} working…`)}`);
  }
  return rows;
}

/** What an open ask looks like above the input. */
export function askRows(ask: ChatAsk, columns: number): string[] {
  if (ask.kind === "question") {
    return [
      ...block(ask.question, columns, paint.warn("? ")),
      ...ask.options.map((option, at) => `  ${paint.dim(`${at + 1}.`)} ${clean(option)}`),
      paint.dim("  type a number or your own answer, then Enter"),
    ];
  }
  if (ask.kind === "approval") {
    const args = typeof ask.arguments === "string" ? ask.arguments : JSON.stringify(ask.arguments);
    return [
      ...block(`Tara asks before using ${toolLabel(ask.tool)}`, columns, paint.warn("! ")),
      `  ${paint.dim(short(args ?? "", Math.max(10, columns - 4)))}`,
      `  ${paint.good("y")} allow   ${paint.bad("n")} refuse`,
    ];
  }
  return [`  ${paint.warn("!")} waiting for ${clean(ask.tool)} on this computer (use ${paint.bold("tara local")})`];
}
