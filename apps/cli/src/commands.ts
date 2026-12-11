import { TaraError } from "@tara/sdk";

import { act, listApps, safeJson } from "./actions.ts";
import { signedApi, type Context } from "./context.ts";
import { chatScreen } from "./chat/app.ts";
import { bookingLine, clean, when } from "./format.ts";
import { start, status } from "./jobs.ts";
import { local } from "./local.ts";
import { models, search } from "./models.ts";
import { style } from "./style.ts";
import { tui } from "./tui.ts";
import { usage } from "./usage.ts";

export const HELP = `tara                           chat with Tara in this terminal (the same as: tara chat)
tara <command>

  chat [chat-id] [--model id]   Tara's own screen: streaming chat and your past chats (Ctrl+O)

  login                         sign in through your browser
  logout                        sign out on this computer
  whoami                        who is signed in
  slots <handle> [minutes]      open times on a booking page
  book <handle> <time> [minutes] [--note "text"]
  bookings                      your upcoming bookings
  cancel <booking-id>           cancel a booking
  tui                           booking, with menus

  do "what you want" [--model id] [--effort level] [--watch]   hand Tara a job; it runs on the server, so you can leave
  status [chat-id] [--watch]    how your jobs and chats are going; --watch says each step
  local "task" [--folder path] [--mode ask|edits|yolo]   Tara works in a folder on this computer
                                ask: every step asks; edits: files are free, commands ask; yolo: nothing asks

  style [name]                  what you see in a chat, here and on the web
  style set <setting> <value>

  usage [days] [--json]         your credit and what you used (default 7 days)
  models                        every model, its kind and its price
  search "words" [--json]       search the web (paid from your credit)

  apps [app or words]           what Orbit's apps can do, or search them
  <app> <action> [inputs]       do it, for example: tara spaces create "Photo wall"
                                --json for programs, --yes once you agree to what is asked,
                                --input '{...}' for all inputs at once, --key to retry safely

Server: TARA_API_URL (and TARA_CORE_URL when the core answers elsewhere)`;

export async function login(context: Context) {
  const open = context.api(() => null);
  const request = await open.device.start("tara-cli");
  context.out(`Open ${request.verification_uri_complete}`);
  context.out(`and check that it shows the code ${request.user_code}`);
  const token = await context.waitForDevice(open, request);
  await context.store.save({ baseUrl: context.baseUrl, token });
  context.out(`Signed in as ${clean((await context.api(() => token).me()).email)}`);
}

function takeNote(args: string[]) {
  const at = args.indexOf("--note");
  if (at === -1) return { args, note: "" };
  return { args: [...args.slice(0, at), ...args.slice(at + 2)], note: args[at + 1] ?? "" };
}

function minutesOf(value: string | undefined, fallback: number) {
  if (value === undefined) return fallback;
  const minutes = Number(value);
  if (!Number.isInteger(minutes) || minutes <= 0) throw new Error("Minutes must be a whole number.");
  return minutes;
}

async function chatInTerminal(rest: string[], context: Context) {
  if (!process.stdin.isTTY || !process.stdout.isTTY) throw new Error("tara chat needs a terminal. To hand Tara a job without one: tara do \"…\"");
  if (!(await context.store.load())) await login(context);
  return chatScreen(rest, context);
}

async function command(argv: string[], context: Context) {
  // On its own in a terminal, `tara` opens the chat; piped, it prints help.
  const [name = process.stdin.isTTY && process.stdout.isTTY ? "chat" : "help", ...rest] = argv;
  const { args, note } = takeNote(rest);
  const need = (value: string | undefined, what: string) => {
    if (!value) throw new Error(`Missing ${what}. See: tara help`);
    return value;
  };

  switch (name) {
    case "help":
    case "--help":
      return context.out(HELP);
    case "login":
      return login(context);
    case "logout": {
      // The file is removed even when the server cannot be reached.
      await signedApi(context).then((api) => api.auth.signOut()).catch(() => context.out("The server could not be told; removing the sign-in here."));
      await context.store.clear();
      return context.out("Signed out.");
    }
    case "whoami": {
      const user = await (await signedApi(context)).me();
      return context.out(`${clean(user.name)} <${clean(user.email)}>`);
    }
    case "slots": {
      const handle = need(args[0], "the handle");
      const api = await signedApi(context);
      const minutes = minutesOf(args[1], (await api.booking.host(handle)).lengths[0] ?? 30);
      const { slots } = await api.booking.slots(handle, minutes);
      if (slots.length === 0) return context.out("No open times this week.");
      for (const slot of slots) context.out(`${when(slot).padEnd(24)}${slot}`);
      return;
    }
    case "book": {
      const handle = need(args[0], "the handle");
      const startsAt = need(args[1], "the time");
      const api = await signedApi(context);
      const minutes = minutesOf(args[2], (await api.booking.host(handle)).lengths[0] ?? 30);
      const booking = await api.booking.book(handle, { startsAt, minutes, note });
      return context.out(`Booked: ${bookingLine(booking)}  id ${booking.id}`);
    }
    case "bookings": {
      const bookings = await (await signedApi(context)).booking.list();
      if (bookings.length === 0) return context.out("Nothing booked.");
      for (const booking of bookings) context.out(`${bookingLine(booking)}  id ${booking.id}`);
      return;
    }
    case "cancel": {
      await (await signedApi(context)).booking.cancel(need(args[0], "the booking id"));
      return context.out("Cancelled.");
    }
    case "chat":
      return chatInTerminal(rest, context);
    case "tui":
      return tui(context);
    case "do":
      return start(rest, context);
    case "status":
      return status(rest, context);
    case "local":
      return local(rest, context);
    case "style":
      return style(rest, context);
    case "usage":
      return usage(rest, context);
    case "models":
      return models(rest, context);
    case "search":
      return search(rest, context);
    case "apps":
      return listApps(rest, context);
    default:
      // The apps are the server's to name. `rest`, because `--note` may be an input of theirs.
      return act(name, rest, context);
  }
}

export function problemText(problem: unknown) {
  if (problem instanceof TaraError && problem.status === 401) return "Your sign-in ended. Run: tara login";
  return clean(problem instanceof Error ? problem.message : String(problem));
}

/** Runs one command and returns the exit code. */
export async function run(argv: string[], context: Context): Promise<number> {
  try {
    await command(argv, context);
    return 0;
  } catch (problem) {
    // A program that asked for JSON gets its errors that way too.
    const status = problem instanceof TaraError ? problem.status : undefined;
    context.out(argv.includes("--json") ? safeJson({ error: { message: problemText(problem), status } }) : problemText(problem));
    return 1;
  }
}
