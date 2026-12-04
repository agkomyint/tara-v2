import { TaraError } from "@tara/sdk";

import { signedApi, type Context } from "./context.ts";
import { bookingLine, clean, when } from "./format.ts";
import { tui } from "./tui.ts";

export const HELP = `tara <command>

  login                         sign in through your browser
  logout                        sign out on this computer
  whoami                        who is signed in
  slots <handle> [minutes]      open times on a booking page
  book <handle> <time> [minutes] [--note "text"]
  bookings                      your upcoming bookings
  cancel <booking-id>           cancel a booking
  tui                           the same, with menus

Server: TARA_API_URL`;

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

async function command(argv: string[], context: Context) {
  const [name = "help", ...rest] = argv;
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
    case "tui":
      return tui(context);
    default:
      throw new Error(`Unknown command: ${clean(name)}. See: tara help`);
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
    context.out(problemText(problem));
    return 1;
  }
}
