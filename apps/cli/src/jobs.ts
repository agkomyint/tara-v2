/**
 * `tara do` and `tara status`: hand Tara a job and leave. It is an ordinary chat on the server, so it carries on
 * with this computer off and can be read, answered and continued in Tara on the web.
 */
import type { ChatTurn, TaraChat } from "@tara/sdk";

import { parseArgs, safeJson } from "./actions.ts";
import { signedApi, type Context } from "./context.ts";
import { clean } from "./format.ts";

const LISTED = 10;

async function signedChat(context: Context): Promise<TaraChat> {
  const api = await signedApi(context);
  return context.chat(() => api.coreToken());
}

/** Text from Tara keeps its lines and nothing else that could control the terminal. */
const lines = (context: Context, text: string) => text.split("\n").forEach((line) => context.out(clean(line)));

export async function start(argv: string[], context: Context) {
  const options = parseArgs(argv);
  const unknown = options.flags.find(([name]) => name !== "model")?.[0];
  // A yes is never given in advance: `--yes` here must not look as if it was.
  if (unknown !== undefined || options.yes || options.key !== undefined || options.input !== undefined) {
    throw new Error("tara do takes only --model and --json. Put the job in quotes.");
  }
  const text = options.words.join(" ").trim();
  if (!text) throw new Error('Say what to do, for example: tara do "make a Space for my photos"');
  const chat = await signedChat(context);
  const model = options.flags.find(([name]) => name === "model")?.[1] ?? (await chat.models())[0]?.id;
  if (!model) throw new Error("No model is available right now.");
  const id = crypto.randomUUID();
  const turn = crypto.randomUUID();
  // `ask`: what needs a yes waits for one instead of being left out.
  await chat.send(id, { id: turn, text, model, ask: true });
  if (options.json) return context.out(safeJson({ chat: id, turn }));
  context.out("Started. You can close this; it carries on without you.");
  context.out(`See how it goes: tara status ${id}`);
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
  const options = parseArgs(argv);
  const [id] = options.words;
  const chat = await signedChat(context);
  if (!id) {
    const chats = (await chat.list()).slice(0, LISTED);
    if (options.json) return context.out(safeJson({ chats }));
    if (chats.length === 0) return context.out('Nothing yet. Start with: tara do "…"');
    for (const item of chats) context.out(`${(item.asking ? "needs you" : item.working ? "working" : "finished").padEnd(11)}${item.id}  ${clean(item.title)}`);
    return;
  }
  const view = await chat.read(id);
  if (options.json) return context.out(safeJson(view));
  const turn = view.turns.at(-1);
  if (!turn) return context.out("Nothing was asked in this chat yet.");
  const replies = view.messages.filter((message) => message.turn === turn.id && message.role === "assistant");
  const open = turn.asks.filter((ask) => ask.state === "open");
  context.out(`${open.length ? "Needs you" : STATE[turn.status]}: ${clean(view.title)}`);
  if (turn.error) context.out(clean(turn.error));
  const used = [...new Set(replies.flatMap((message) => message.tools))];
  if (used.length) context.out(`Used: ${used.map(clean).join(", ")}`);
  const said = replies.findLast((message) => message.text)?.text;
  if (said) lines(context, said);
  for (const ask of open) {
    if (ask.kind === "question") {
      lines(context, ask.question);
      for (const option of ask.options) context.out(`  - ${clean(option)}`);
    } else {
      context.out(`Tara asks before using ${clean(ask.tool)}:`);
      lines(context, safeJson(ask.arguments, 2));
    }
  }
  if (open.length) context.out("Answer in Tara on the web, in this chat. It waits 24 hours.");
}
