/**
 * `tara do` and `tara status`: hand Tara a job and leave. It is an ordinary chat on the server, so it carries on
 * with this computer off and can be read, answered and continued in Tara on the web.
 */
import { DEFAULT_THREAD_STYLE, replyParts, seconds, toolLabel, type ChatEffort, type ChatTurn, type ChatView, type TaraChat, type ThreadStyle } from "@tara/sdk";

import { parseArgs, safeJson } from "./actions.ts";
import { signedApi, type Context } from "./context.ts";
import { clean } from "./format.ts";

const LISTED = 10;
const EVERY_MS = 2000;

/** `--watch` takes no value, so it is taken out before the rest is read. */
function watched(argv: string[]) {
  const end = argv.indexOf("--");
  const at = argv.indexOf("--watch");
  const watch = at !== -1 && (end === -1 || at < end);
  return { watch, rest: watch ? argv.filter((_, index) => index !== at) : argv };
}

export async function signedChat(context: Context): Promise<TaraChat> {
  const api = await signedApi(context);
  return context.chat(() => api.coreToken());
}

/** How the person wants a chat shown. Not being able to read that never stops them reading the chat. */
export const savedStyle = (chat: TaraChat) => chat.style().catch(() => DEFAULT_THREAD_STYLE);

/** Text from Tara keeps its lines and nothing else that could control the terminal. */
const lines = (context: Context, text: string) => text.split("\n").forEach((line) => context.out(clean(line)));

export async function start(argv: string[], context: Context) {
  const { watch, rest } = watched(argv);
  const options = parseArgs(rest);
  const unknown = options.flags.find(([name]) => name !== "model" && name !== "effort")?.[0];
  // A yes is never given in advance: `--yes` here must not look as if it was.
  if (unknown !== undefined || options.yes || options.key !== undefined || options.input !== undefined) {
    throw new Error("tara do takes only --model, --effort, --watch and --json. Put the job in quotes.");
  }
  const text = options.words.join(" ").trim();
  if (!text) throw new Error('Say what to do, for example: tara do "make a Space for my photos"');
  const chat = await signedChat(context);
  const model = options.flags.find(([name]) => name === "model")?.[1] ?? (await chat.models())[0]?.id;
  if (!model) throw new Error("No model is available right now.");
  // How hard the model may think. Left out, the model decides; the server checks the value.
  const effortValue = options.flags.find(([name]) => name === "effort")?.[1] ?? undefined;
  if (effortValue !== undefined && !["none", "minimal", "low", "medium", "high", "xhigh", "max"].includes(effortValue)) {
    throw new Error("--effort is one of: none, minimal, low, medium, high, xhigh, max. Left out, the model decides.");
  }
  const effort = effortValue as ChatEffort | undefined;
  const id = crypto.randomUUID();
  const turn = crypto.randomUUID();
  // `ask`: what needs a yes waits for one instead of being left out.
  await chat.send(id, { id: turn, text, model, ...(effort ? { effort } : {}), ask: true });
  if (options.json) return context.out(safeJson(watch ? await follow(context, chat, id, false) : { chat: id, turn }));
  context.out("Started. You can close this; it carries on without you.");
  context.out(`See how it goes: tara status ${id}`);
  if (!watch) return;
  const style = await savedStyle(chat);
  report(context, await follow(context, chat, id, style.tools !== "off"), style);
}

/** Reads the chat until the reply ends or needs the person, saying each step as it is taken. Stopping this stops nothing on the server. */
async function follow(context: Context, chat: TaraChat, id: string, say: boolean): Promise<ChatView> {
  let said = 0;
  for (;;) {
    const view = await chat.read(id);
    const turn = view.turns.at(-1);
    if (say && turn) {
      const used = view.messages.filter((message) => message.turn === turn.id && message.role === "assistant").flatMap((message) => message.tools);
      for (const tool of used.slice(said)) context.out(`  · ${clean(tool)}`);
      said = used.length;
    }
    // `waiting` with nothing asked is Tara waiting for its own helpers.
    if (!turn || turn.status === "done" || turn.status === "failed" || turn.status === "stopped" || turn.asks.some((ask) => ask.state === "open")) return view;
    await new Promise((resolve) => setTimeout(resolve, EVERY_MS));
  }
}

const STATE: Record<ChatTurn["status"], string> = {
  queued: "Waiting to start",
  running: "Working",
  waiting: "Waiting",
  done: "Finished",
  failed: "Failed",
  stopped: "Stopped",
};

export async function status(argv: string[], context: Context) {
  const { watch, rest } = watched(argv);
  const options = parseArgs(rest);
  const [id] = options.words;
  if (watch && !id) throw new Error("Say which one to watch: tara status <id> --watch");
  const chat = await signedChat(context);
  if (!id) {
    const chats = (await chat.list()).slice(0, LISTED);
    if (options.json) return context.out(safeJson({ chats }));
    if (chats.length === 0) return context.out('Nothing yet. Start with: tara do "…"');
    for (const item of chats) context.out(`${(item.asking ? "needs you" : item.working ? "working" : "finished").padEnd(11)}${item.id}  ${clean(item.title)}`);
    return;
  }
  if (options.json) return context.out(safeJson(watch ? await follow(context, chat, id, false) : await chat.read(id)));
  const style = await savedStyle(chat);
  report(context, watch ? await follow(context, chat, id, style.tools !== "off") : await chat.read(id), style);
}

/** One reply under the person's style, in the order the web shows it. */
function reply(context: Context, view: ChatView, at: number, style: ThreadStyle) {
  const message = view.messages[at];
  const parts = replyParts(view, at, style);
  if (parts.reasoning) {
    const { text, open, ms } = parts.reasoning;
    context.out(`Reasoning${ms ? ` (${seconds(ms)})` : ""}${open ? ":" : " is folded: tara style set reasoning open"}`);
    if (open) text.split("\n").forEach((line) => context.out(`  ${clean(line)}`));
  }
  if (message.text) lines(context, message.text);
  if (parts.tools?.calls) {
    for (const call of parts.tools.calls) {
      context.out(`Used: ${clean(toolLabel(call.name))} ${clean(call.arguments).slice(0, 200)}${call.ok === false ? " (failed)" : ""}`);
      if (call.result !== undefined) context.out(`  → ${clean(call.result).slice(0, 200)}`);
    }
  } else if (parts.tools) context.out(`Used: ${parts.tools.names.map(clean).join(", ")}`);
  if (parts.agents) {
    for (const agent of view.turns.find((turn) => turn.id === message.turn)?.agents ?? []) context.out(`Subagent (${agent.status}): ${clean(agent.task ?? "task")}`);
  }
  if (parts.meta.length) context.out(parts.meta.map(clean).join(" · "));
}

export function report(context: Context, view: ChatView, style: ThreadStyle) {
  const turn = view.turns.at(-1);
  if (!turn) return context.out("Nothing was asked in this chat yet.");
  const open = turn.asks.filter((ask) => ask.state === "open");
  context.out(`${open.length ? "Needs you" : STATE[turn.status]}: ${clean(view.title)}`);
  if (turn.error) context.out(clean(turn.error));
  view.messages.forEach((message, at) => {
    if (message.turn === turn.id && message.role === "assistant") reply(context, view, at, style);
  });
  if (view.messages.some((message) => message.turn === turn.id && message.tools.includes("write_note"))) context.out("It saved a note: tara notes list");
  for (const ask of open) {
    if (ask.kind === "question") {
      lines(context, ask.question);
      for (const option of ask.options) context.out(`  - ${clean(option)}`);
    } else if (ask.kind === "device") {
      context.out(`Waiting for tara local to run ${clean(ask.tool)} on your computer.`);
    } else {
      context.out(`Tara asks before using ${clean(ask.tool)}:`);
      lines(context, safeJson(ask.arguments, 2));
    }
  }
  if (open.length) context.out("Answer in Tara on the web, in this chat. It waits 24 hours.");
}
