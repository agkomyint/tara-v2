/** `tara apps` and `tara <app> <action>`: Orbit's apps from a terminal, for people and coding agents. */
import { TaraError, type ActionAnswer, type AppAction, type TaraApp, type TaraApps } from "@tara/sdk";

import { signedApi, type Context } from "./context.ts";
import { clean } from "./format.ts";

export type Options = { json: boolean; yes: boolean; key?: string; input?: string; flags: [string, string | undefined][]; words: string[] };

/** `--json`, `--yes`, `--key` and `--input` are the CLI's own; every other `--flag` is one of the action's inputs. */
export function parseArgs(argv: string[]): Options {
  const options: Options = { json: false, yes: false, flags: [], words: [] };
  for (let at = 0; at < argv.length; at += 1) {
    const word = argv[at];
    // After a bare `--`, everything is text, even what starts with dashes.
    if (word === "--") {
      options.words.push(...argv.slice(at + 1));
      break;
    }
    if (!word.startsWith("--")) {
      options.words.push(word);
      continue;
    }
    const equals = word.indexOf("=");
    const name = word.slice(2, equals === -1 ? undefined : equals);
    if (name === "json") options.json = true;
    else if (name === "yes") options.yes = true;
    else {
      const next = argv[at + 1];
      const value = equals !== -1 ? word.slice(equals + 1) : next === undefined || next.startsWith("--") ? undefined : (at++, next);
      if (name === "key") options.key = value;
      else if (name === "input") options.input = value;
      else options.flags.push([name, value]);
    }
  }
  return options;
}

const flagOf = (property: string) => property.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);

type Property = { type?: string; items?: { type?: string } };

function typed(flag: string, { type, items }: Property = {}, value: string | undefined): unknown {
  // A list of words can be written ada,bo instead of as JSON.
  if (type === "array" && items?.type === "string" && value !== undefined && !value.trimStart().startsWith("[")) {
    return value.split(",").map((word) => word.trim()).filter(Boolean);
  }
  if (type === "boolean") {
    if (value === undefined || value === "true") return true;
    if (value === "false") return false;
    throw new Error(`--${flag} is true or false.`);
  }
  if (value === undefined) throw new Error(`--${flag} needs a value.`);
  if (type === "array" || type === "object") {
    try {
      return JSON.parse(value) as unknown;
    } catch {
      throw new Error(`--${flag} needs JSON.`);
    }
  }
  if ((type === "number" || type === "integer") && value.trim() !== "" && Number.isFinite(Number(value))) return Number(value);
  return value;
}

/** Plain words fill the required inputs in order; flags name the rest. The server checks the values. */
export function actionInput(action: AppAction, options: Options): Record<string, unknown> {
  const { properties = {}, required = [] } = action.input_schema;
  let input: Record<string, unknown> = {};
  if (options.input !== undefined) {
    const parsed = typed("input", { type: "object" }, options.input);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new Error("--input needs a JSON object.");
    input = parsed as Record<string, unknown>;
  }
  for (const [flag, value] of options.flags) {
    const property = Object.keys(properties).find((name) => name === flag || flagOf(name) === flag);
    if (!property) throw new Error(`This action has no --${clean(flag)}.`);
    input[property] = typed(flag, properties[property], value);
  }
  const open = required.filter((name) => !(name in input));
  if (options.words.length > open.length) throw new Error(`Too many words. Put text with spaces in quotes.`);
  options.words.forEach((word, at) => (input[open[at]] = typed(flagOf(open[at]), properties[open[at]], word)));
  return input;
}

/** What other people wrote stays as it is, written so that it cannot control the terminal. */
export const safeJson = (value: unknown, indent?: number) =>
  JSON.stringify(value, null, indent).replace(/[\u007f-\u009f\u200e\u200f\u2028-\u202e\u2066-\u2069]/g, (character) => `\\u${character.charCodeAt(0).toString(16).padStart(4, "0")}`);

function usage(app: string, action: AppAction) {
  const { properties = {}, required = [] } = action.input_schema;
  const inputs = [
    ...required.map((name) => `<${flagOf(name)}>`),
    ...Object.keys(properties).filter((name) => !required.includes(name)).map((name) => `[--${flagOf(name)}]`),
  ];
  return `tara ${app} ${action.name} ${inputs.join(" ")}`.trimEnd() + (action.ask_first ? "   (asks you first)" : "");
}

function describe(context: Context, app: TaraApp) {
  context.out(`${clean(app.name)}: ${clean(app.description)}`);
  for (const action of app.actions) {
    context.out(`  ${usage(app.app, action)}`);
    context.out(`      ${clean(action.description)}`);
  }
}

/** Null when no app has that id. */
const find = (apps: TaraApps, id: string): Promise<TaraApp | null> =>
  apps.describe(id).catch((problem) => {
    if (problem instanceof TaraError && problem.status === 404) return null;
    throw problem;
  });

async function signedApps(context: Context): Promise<TaraApps> {
  const api = await signedApi(context);
  // The core takes a ten-minute token, bought with the sign-in.
  return context.apps(() => api.coreToken());
}

export async function listApps(argv: string[], context: Context) {
  const options = parseArgs(argv);
  const apps = await signedApps(context);
  const query = options.words.join(" ");
  // One word that names an app shows that app; anything else searches.
  const one = options.words.length === 1 && /^[a-z0-9-]+$/.test(query) ? await find(apps, query) : null;
  if (one) return options.json ? context.out(safeJson(one)) : describe(context, one);
  const found = await apps.list(query);
  if (options.json) return context.out(safeJson({ apps: found }));
  if (found.length === 0) return context.out("No app matches. See: tara apps");
  for (const app of found) context.out(`${clean(app.app).padEnd(14)}${clean(app.description)}`);
  context.out("See what one can do: tara apps <app>");
}

function show(context: Context, answer: ActionAnswer, json: boolean) {
  if (json) return context.out(safeJson(answer));
  context.out(safeJson(answer.result, 2));
  if (answer.show) context.out(`See it in Tara on the web or desktop: Orbit, ${clean(answer.show.app)}, ${clean(answer.show.id)}`);
}

export async function act(name: string, argv: string[], context: Context) {
  const options = parseArgs(argv);
  const apps = await signedApps(context);
  const app = /^[a-z0-9-]+$/.test(name) ? await find(apps, name) : null;
  if (!app) throw new Error(`Unknown command: ${clean(name)}. See: tara help`);
  const [wanted, ...words] = options.words;
  if (!wanted || wanted === "help") return describe(context, app);
  const action = app.actions.find((other) => other.name === wanted);
  if (!action) throw new Error(`${app.name} cannot ${clean(wanted)}. See: tara apps ${app.app}`);
  const input = actionInput(action, { ...options, words });

  let yes = options.yes;
  if (action.ask_first && !yes) {
    // A question printed into --json output would break whatever reads it.
    if (options.json) throw new Error("This needs the person's yes. Ask them, then add --yes.");
    context.out(action.description);
    context.out(safeJson(input, 2));
    const answer = await context.ask("Go ahead? [y/N] ");
    if (answer?.trim().toLowerCase() !== "y") throw new Error("Nothing was changed.");
    yes = true;
  }
  show(context, await apps.run(app.app, action.name, input, { yes, key: options.key }), options.json);
}
