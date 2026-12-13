/**
 * `tara local "task"`: Tara works in a folder on this computer. The reply is made on the server like any chat; when it
 * wants to list, read, change or run something here, the call waits until this command runs it, inside the folder
 * only, and sends back what came of it. How much needs a yes is the person's choice (`--mode`):
 *
 * - `ask` (the default): every call, reads included, waits for a yes here.
 * - `edits`: reading and changing files is free; running a command asks.
 * - `yolo`: nothing asks. Tara still cannot leave the folder, but a command can do anything this user can.
 *
 * Only the folder's name is sent, never its path. Stopping this command (Ctrl+C) stops the reply.
 */
import { lstat, mkdir, readdir, readFile, realpath, stat, writeFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import type { ChatAsk, ChatComputer, ChatEffort, ChatView, TaraChat } from "@tara/sdk";

import { parseArgs, safeJson } from "./actions.ts";
import type { Context } from "./context.ts";
import { clean } from "./format.ts";
import { report, savedStyle, signedChat } from "./jobs.ts";

export const MODES = ["ask", "edits", "yolo"] as const;
export type Mode = (typeof MODES)[number];
const READS = new Set(["local_list_files", "local_read_file", "local_search"]);
const EDITS = new Set(["local_write_file", "local_edit_file"]);
/** What the server takes back from one call. */
const MAX_RESULT = 200_000;
const MAX_LISTED = 1000;
const MAX_MATCHES = 300;
/** Files larger than this are not searched or read whole. */
const MAX_FILE = 2 << 20;
const SKIP = new Set([".git", "node_modules", ".next", "dist", "build", "target", ".venv", "__pycache__", ".turbo", ".cache"]);
const EVERY_MS = 1000;

/** Whether this call needs the person's yes under their mode. */
export function needsYes(mode: Mode, tool: string) {
  if (mode === "yolo") return false;
  if (mode === "edits") return !READS.has(tool) && !EDITS.has(tool);
  return true;
}

function cut(text: string) {
  return text.length <= MAX_RESULT ? text : `${text.slice(0, MAX_RESULT - 40)}\n… (cut: ${text.length} characters in all)`;
}

/** A path the model named, made absolute and kept inside the folder, links included. */
export async function inside(root: string, path: string | undefined): Promise<string> {
  const wanted = resolve(root, path ?? ".");
  const within = (target: string) => {
    const rel = relative(root, target);
    return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
  };
  if (!within(wanted)) throw new Error("That path is outside the project folder.");
  // The nearest part that exists, with links followed, must still be inside.
  let existing = wanted;
  for (;;) {
    try {
      const real = await realpath(existing);
      if (!within(real)) throw new Error("That path leads outside the project folder.");
      return wanted;
    } catch (problem) {
      if (problem instanceof Error && problem.message.includes("outside")) throw problem;
      const parent = dirname(existing);
      if (parent === existing) return wanted;
      existing = parent;
    }
  }
}

const shown = (root: string, path: string) => relative(root, path).split(sep).join("/") || ".";

async function walk(from: string, each: (path: string) => Promise<boolean>) {
  const queue = [from];
  while (queue.length) {
    const folder = queue.shift()!;
    let entries;
    try {
      entries = await readdir(folder, { withFileTypes: true });
    } catch {
      continue;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (SKIP.has(entry.name)) continue;
      const path = join(folder, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) queue.push(path);
      else if (entry.isFile() && !(await each(path))) return;
    }
  }
}

function globRegex(glob: string) {
  const body = glob.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".");
  return new RegExp(`^${body}$`, "i");
}

async function text(path: string) {
  const info = await stat(path);
  if (info.size > MAX_FILE) throw new Error(`The file is ${info.size} bytes; at most ${MAX_FILE} are read.`);
  const content = await readFile(path, "utf8");
  if (content.includes("\0")) throw new Error("That is not a text file.");
  return content;
}

function shellCommand(device: ChatComputer, command: string): string[] {
  if (device.shell === "powershell") return ["powershell", "-NoProfile", "-NonInteractive", "-Command", command];
  if (device.shell === "cmd") return ["cmd", "/d", "/s", "/c", command];
  return [device.shell, "-c", command];
}

async function run(root: string, device: ChatComputer, command: string, seconds: number) {
  const started = Date.now();
  const child = Bun.spawn(shellCommand(device, command), { cwd: root, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    child.kill();
  }, seconds * 1000);
  const [stdout, stderr, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
  clearTimeout(timer);
  const half = MAX_RESULT / 2 - 200;
  const tail = (value: string) => (value.length > half ? `… (start cut)\n${value.slice(-half)}` : value);
  return {
    ok: code === 0 && !timedOut,
    result: `exit ${timedOut ? `none: stopped after ${seconds} s` : code} in ${Date.now() - started} ms\n--- stdout\n${tail(stdout)}\n--- stderr\n${tail(stderr)}`,
  };
}

/** Runs one `local_` call inside `root`. Never throws: what went wrong is the answer. */
export async function perform(root: string, device: ChatComputer, tool: string, input: Record<string, unknown>): Promise<{ ok: boolean; result: string }> {
  const str = (name: string) => (typeof input[name] === "string" ? (input[name] as string) : undefined);
  try {
    switch (tool) {
      case "local_list_files": {
        const from = await inside(root, str("folder"));
        const files: string[] = [];
        await walk(from, async (path) => {
          files.push(shown(root, path));
          return files.length < MAX_LISTED;
        });
        return { ok: true, result: files.length ? files.join("\n") + (files.length >= MAX_LISTED ? "\n… (more not listed)" : "") : "(no files)" };
      }
      case "local_read_file":
        return { ok: true, result: cut(await text(await inside(root, str("path")))) };
      case "local_write_file": {
        const path = await inside(root, str("path"));
        const content = str("content") ?? "";
        await mkdir(dirname(path), { recursive: true });
        await writeFile(path, content, "utf8");
        return { ok: true, result: `Wrote ${shown(root, path)} (${content.length} characters).` };
      }
      case "local_edit_file": {
        const path = await inside(root, str("path"));
        const [oldText, newText] = [str("oldText") ?? "", str("newText") ?? ""];
        if (!oldText) return { ok: false, result: "oldText is empty." };
        const content = await text(path);
        const found = content.split(oldText).length - 1;
        if (found !== 1) return { ok: false, result: found === 0 ? "oldText was not found. Read the file again." : `oldText was found ${found} times; include more lines around it.` };
        await writeFile(path, content.replace(oldText, () => newText), "utf8");
        return { ok: true, result: `Changed ${shown(root, path)}.` };
      }
      case "local_search": {
        const pattern = new RegExp(str("pattern") ?? "", "");
        const from = await inside(root, str("folder"));
        const only = str("glob") ? globRegex(str("glob")!) : null;
        const lines: string[] = [];
        await walk(from, async (path) => {
          if (only && !only.test(basename(path))) return true;
          let content: string;
          try {
            content = await text(path);
          } catch {
            return true;
          }
          content.split(/\r?\n/).forEach((line, at) => {
            if (lines.length < MAX_MATCHES && pattern.test(line)) lines.push(`${shown(root, path)}:${at + 1}: ${line.slice(0, 300)}`);
          });
          return lines.length < MAX_MATCHES;
        });
        return { ok: true, result: lines.length ? lines.join("\n") : "No matches." };
      }
      case "local_run": {
        const command = str("command") ?? "";
        if (!command.trim()) return { ok: false, result: "command is empty." };
        const seconds = Math.min(600, Math.max(1, Number(input.seconds) || 120));
        return await run(root, device, command, seconds);
      }
      default:
        return { ok: false, result: "There is no such tool here." };
    }
  } catch (problem) {
    return { ok: false, result: problem instanceof Error ? problem.message : String(problem) };
  }
}

/** One line saying what a call does, safe for the terminal. */
function describe(tool: string, input: Record<string, unknown>) {
  const value = String(input.command ?? input.path ?? input.pattern ?? input.folder ?? "");
  return `${tool.replace("local_", "").replaceAll("_", " ")}${value ? `: ${clean(value).slice(0, 160)}` : ""}`;
}

export function thisDevice(folder: string): ChatComputer {
  const os = process.platform === "win32" ? "windows" : process.platform === "darwin" ? "macos" : "linux";
  const shell = os === "windows" ? "powershell" : process.env.SHELL?.endsWith("zsh") ? "zsh" : Bun.which("bash") ? "bash" : "sh";
  return { folder: basename(folder) || "project", os, shell };
}

export async function local(argv: string[], context: Context) {
  const options = parseArgs(argv);
  const flag = (name: string) => options.flags.find(([key]) => key === name)?.[1] ?? undefined;
  const unknown = options.flags.find(([name]) => !["model", "effort", "mode", "folder"].includes(name))?.[0];
  if (unknown !== undefined || options.yes || options.key !== undefined || options.input !== undefined) {
    throw new Error("tara local takes --folder, --mode, --model and --effort. Put the task in quotes.");
  }
  const mode = (flag("mode") ?? "ask") as Mode;
  if (!MODES.includes(mode)) throw new Error("--mode is ask (every call asks), edits (files are free, commands ask) or yolo (nothing asks).");
  const text = options.words.join(" ").trim();
  if (!text) throw new Error('Say what to do, for example: tara local "make the failing test pass" --mode edits');
  const root = await realpath(resolve(flag("folder") ?? process.cwd()));
  if (!(await lstat(root)).isDirectory()) throw new Error("--folder must be a folder.");
  const device = thisDevice(root);
  const chat = await signedChat(context);
  const model = flag("model") ?? (await chat.models())[0]?.id;
  if (!model) throw new Error("No model is available right now.");
  const effort = flag("effort") as ChatEffort | undefined;
  const id = crypto.randomUUID();
  const turn = crypto.randomUUID();
  await chat.send(id, { id: turn, text, model, ...(effort ? { effort } : {}), ask: true, device });
  context.out(`Working in ${root} (mode: ${mode}). Ctrl+C stops the reply.`);
  if (mode === "yolo") context.out("yolo: commands run without asking, with everything this user may do.");
  const stop = () => {
    void chat.stop(turn).finally(() => process.exit(130));
  };
  process.once("SIGINT", stop);
  try {
    const view = await loop(context, chat, id, turn, root, device, mode);
    if (options.json) return context.out(safeJson(view));
    report(context, view, await savedStyle(chat));
    context.out(`Continue on the web in this chat, or follow it: tara status ${id}`);
  } finally {
    process.off("SIGINT", stop);
  }
}

/** Reads the chat until the reply ends, running and answering what it asks of this computer and of the person. */
async function loop(context: Context, chat: TaraChat, id: string, turn: string, root: string, device: ChatComputer, mode: Mode): Promise<ChatView> {
  const handled = new Set<string>();
  for (;;) {
    const view = await chat.read(id);
    const current = view.turns.find((each) => each.id === turn);
    if (!current || current.status === "done" || current.status === "failed" || current.status === "stopped") return view;
    for (const ask of current.asks.filter((each) => each.state === "open" && !handled.has(each.call))) {
      handled.add(ask.call);
      await chat.answer(turn, ask.call, await answerOne(context, ask, root, device, mode));
    }
    await new Promise((done) => setTimeout(done, EVERY_MS));
  }
}

async function answerOne(context: Context, ask: ChatAsk, root: string, device: ChatComputer, mode: Mode) {
  if (ask.kind === "question") {
    context.out(clean(ask.question));
    ask.options.forEach((option, at) => context.out(`  ${at + 1}. ${clean(option)}`));
    const said = (await context.ask("> "))?.trim() ?? "";
    const picked = ask.options[Number(said) - 1];
    return { text: picked ?? (said || "(no answer)") };
  }
  const input = (ask.arguments && typeof ask.arguments === "object" ? ask.arguments : {}) as Record<string, unknown>;
  if (ask.kind === "approval") {
    context.out(`Tara asks before using ${clean(ask.tool)}:`);
    safeJson(ask.arguments, 2).split("\n").forEach((line) => context.out(`  ${clean(line)}`));
    return { allow: (await context.ask("Allow? [y/N] "))?.trim().toLowerCase() === "y" };
  }
  const line = describe(ask.tool, input);
  if (needsYes(mode, ask.tool)) {
    if (ask.tool === "local_write_file" || ask.tool === "local_edit_file") {
      const shownText = String(ask.tool === "local_edit_file" ? `- ${input.oldText ?? ""}\n+ ${input.newText ?? ""}` : input.content ?? "");
      shownText.split("\n").slice(0, 40).forEach((row) => context.out(`    ${clean(row)}`));
    }
    const said = (await context.ask(`Allow ${line}? [y/N] `))?.trim().toLowerCase();
    if (said !== "y") return { ok: false, result: "The person did not allow this. Ask them what to do instead, or try another way." };
  } else context.out(`  · ${line}`);
  const done = await perform(root, device, ask.tool, input);
  if (ask.tool === "local_run") context.out(`    ${clean(done.result.split("\n")[0] ?? "")}`);
  return done;
}
