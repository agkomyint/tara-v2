import type { TaraApi } from "@tara/sdk";

import { login, problemText } from "./commands.ts";
import { signedApi, type Context } from "./context.ts";
import { bookingLine, clean, when } from "./format.ts";

/** Prints a numbered list and returns the chosen item, or undefined to go back. */
async function pick<T>(context: Context, items: readonly T[], label: (item: T) => string): Promise<T | undefined> {
  items.forEach((item, index) => context.out(`  ${index + 1}. ${label(item)}`));
  const answer = await context.ask("Number (Enter to go back): ");
  return items[Number(answer?.trim()) - 1];
}

async function book(context: Context, api: TaraApi) {
  const handle = (await context.ask("Booking page handle: "))?.trim();
  if (!handle) return;
  const host = await api.booking.host(handle);
  context.out(`${clean(host.title)} with ${clean(host.name)}`);
  const minutes = host.lengths.length === 1 ? host.lengths[0] : await pick(context, host.lengths, (length) => `${length} minutes`);
  if (!minutes) return;
  const { slots } = await api.booking.slots(handle, minutes);
  if (slots.length === 0) return context.out("No open times this week.");
  const slot = await pick(context, slots, when);
  if (!slot) return;
  const note = (await context.ask("Note (optional): "))?.trim() ?? "";
  if ((await context.ask(`Book ${when(slot)}? (y/N) `))?.trim().toLowerCase() !== "y") return context.out("Not booked.");
  context.out(`Booked: ${bookingLine(await api.booking.book(handle, { startsAt: slot, minutes, note }))}`);
}

async function mine(context: Context, api: TaraApi) {
  const bookings = await api.booking.list();
  if (bookings.length === 0) return context.out("Nothing booked.");
  context.out("Pick a booking to cancel it.");
  const chosen = await pick(context, bookings, bookingLine);
  if (!chosen) return;
  if ((await context.ask("Cancel this booking? (y/N) "))?.trim().toLowerCase() !== "y") return;
  await api.booking.cancel(chosen.id);
  context.out("Cancelled.");
}

export async function tui(context: Context) {
  if (!(await context.store.load())) await login(context);
  const api = await signedApi(context);
  const user = await api.me();
  context.out(`Tara  ·  ${clean(user.email)}`);
  for (;;) {
    context.out("\n  1. My bookings\n  2. Book a time\n  q. Quit");
    const choice = (await context.ask("> "))?.trim().toLowerCase();
    if (choice === undefined || choice === "q") return;
    // One failed action does not close the program.
    try {
      if (choice === "1") await mine(context, api);
      if (choice === "2") await book(context, api);
    } catch (problem) {
      context.out(problemText(problem));
    }
  }
}
