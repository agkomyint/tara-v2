/** `tara style`: the same saved chat style the web edits. See docs/chat-style.md. */
import { THREAD_STYLE_FIELDS, THREAD_STYLE_PRESETS, presetOf, type ThreadStyle, type ThreadStyleField } from "@tara/sdk";

import { parseArgs, safeJson } from "./actions.ts";
import type { Context } from "./context.ts";
import { signedChat } from "./jobs.ts";

/** How a value is typed here: shown and hidden are `on` and `off`. */
const word = (value: string | boolean) => (typeof value === "boolean" ? (value ? "on" : "off") : value);
const choices = (field: ThreadStyleField) => field.values.map((choice) => word(choice.value)).join("|");

function show(context: Context, style: ThreadStyle) {
  context.out(`Chat style: ${presetOf(style) ?? "your own mix"}`);
  for (const field of THREAD_STYLE_FIELDS) {
    context.out(`  ${field.key.padEnd(11)}${word(style[field.key]).padEnd(11)}${choices(field)}${field.screensOnly ? "  (screens only)" : ""}`);
  }
  context.out(`Change: tara style <${THREAD_STYLE_PRESETS.map((preset) => preset.id).join("|")}>, or tara style set <name> <value>`);
}

function changesOf(words: string[]): Partial<ThreadStyle> | undefined {
  const [first, key, value, ...rest] = words;
  if (first === undefined) return undefined;
  if (first === "set") {
    const field = THREAD_STYLE_FIELDS.find((other) => other.key === key);
    const choice = field?.values.find((other) => word(other.value) === value);
    if (!field) throw new Error("There is no such setting. See: tara style");
    if (!choice || rest.length) throw new Error(`${field.key} can be: ${choices(field)}`);
    return { [field.key]: choice.value } as Partial<ThreadStyle>;
  }
  const preset = THREAD_STYLE_PRESETS.find((other) => other.id === first);
  if (!preset || key !== undefined) throw new Error("There is no such style. See: tara style");
  return preset.style;
}

export async function style(argv: string[], context: Context) {
  const options = parseArgs(argv);
  if (options.flags.length || options.yes || options.key !== undefined || options.input !== undefined) {
    throw new Error("tara style takes only --json.");
  }
  const changes = changesOf(options.words);
  const chat = await signedChat(context);
  const saved = changes ? await chat.saveStyle(changes) : await chat.style();
  if (options.json) return context.out(safeJson({ preset: presetOf(saved), style: saved }));
  show(context, saved);
}
