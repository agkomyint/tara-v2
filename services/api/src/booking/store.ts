import type { Booking, BookingHost, BookingPage, BookingPageInput } from "@tara/sdk";
import { and, asc, eq, gt, gte, isNull, lt, or, sql } from "drizzle-orm";

import type { Db } from "../db/index.ts";
import { booking, bookingPage, user } from "../db/schema.ts";
import { BOOKINGS_PER_DAY, isOpenSlot, OPEN_BOOKINGS_PER_HOST, openSlots, type Busy } from "./rules.ts";

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type Q = Db | Tx;
type Status = 400 | 404 | 409 | 429;
export type Result<T> = { ok: true; value: T } | { ok: false; error: string; status: Status };
const fail = (error: string, status: Status = 400) => ({ ok: false as const, error, status });

const DAY_MS = 86_400_000;
const CLOSED = "This booking page is not open.";

function toPage(row: typeof bookingPage.$inferSelect): BookingPage {
  const { userId: _userId, updatedAt: _updatedAt, ...page } = row;
  return page;
}

export async function getPage(db: Q, userId: string): Promise<BookingPage | null> {
  const [row] = await db.select().from(bookingPage).where(eq(bookingPage.userId, userId));
  return row ? toPage(row) : null;
}

export async function savePage(db: Db, userId: string, input: BookingPageInput): Promise<Result<BookingPage>> {
  const [taken] = await db.select({ userId: bookingPage.userId }).from(bookingPage).where(eq(bookingPage.handle, input.handle));
  if (taken && taken.userId !== userId) return fail("That address is taken.", 409);
  try {
    await db.insert(bookingPage).values({ userId, ...input }).onConflictDoUpdate({ target: bookingPage.userId, set: { ...input, updatedAt: new Date() } });
  } catch (error) {
    // Two people saving the same new address at once: the unique index decides.
    if (/unique|duplicate/i.test(`${error} ${(error as { cause?: unknown }).cause}`)) return fail("That address is taken.", 409);
    throw error;
  }
  return { ok: true, value: (await getPage(db, userId))! };
}

async function openPage(db: Q, handle: string) {
  const [row] = await db.select({ page: bookingPage, name: user.name, image: user.image }).from(bookingPage)
    .innerJoin(user, eq(user.id, bookingPage.userId)).where(eq(bookingPage.handle, handle.toLowerCase()));
  if (!row || !row.page.enabled || !row.page.hours.length) return null;
  const host: BookingHost = {
    name: row.name || "Member", image: row.image, handle: row.page.handle, title: row.page.title, note: row.page.note,
    lengths: row.page.lengths, timezone: row.page.timezone,
  };
  return { host, page: row.page };
}

/** Everything that already takes one of these people's time, hosting or visiting. */
async function busyFor(db: Q, userIds: string[], from: Date, to: Date): Promise<Busy[]> {
  const people = userIds.flatMap((id) => [eq(booking.hostId, id), eq(booking.guestId, id)]);
  const rows = await db.select({ start: booking.startsAt, end: booking.endsAt }).from(booking)
    .where(and(or(...people), isNull(booking.cancelledAt), lt(booking.startsAt, to), gt(booking.endsAt, from)));
  return rows.map((row) => ({ start: row.start.getTime(), end: row.end.getTime() }));
}

export async function slots(db: Db, handle: string, minutes: number, from: Date, days = 7, now = new Date()): Promise<Result<{ host: BookingHost; slots: string[]; until: string }>> {
  const found = await openPage(db, handle);
  if (!found) return fail(CLOSED, 404);
  if (!found.page.lengths.includes(minutes)) return fail("Pick one of the listed lengths.");
  const start = new Date(Math.max(from.getTime(), now.getTime()));
  const end = new Date(start.getTime() + Math.min(Math.max(days, 1), 14) * DAY_MS);
  const busy = await busyFor(db, [found.page.userId], new Date(start.getTime() - DAY_MS), new Date(end.getTime() + DAY_MS));
  return {
    ok: true,
    value: {
      host: found.host,
      slots: openSlots(found.page, busy, minutes, start, end, now).map((slot) => slot.toISOString()),
      until: new Date(now.getTime() + found.page.daysAhead * DAY_MS).toISOString(),
    },
  };
}

export async function host(db: Db, handle: string): Promise<BookingHost | null> {
  return (await openPage(db, handle))?.host ?? null;
}

/**
 * Book one slot. Host and guest are both locked for the whole check and insert, so two requests at the same moment,
 * on any copy of the API, cannot take overlapping times. Locks are taken in id order so they cannot deadlock.
 */
export async function book(db: Db, guest: { id: string; name: string }, handle: string, input: { startsAt: string; minutes: number; note: string }, now = new Date()): Promise<Result<Booking>> {
  const found = await openPage(db, handle);
  if (!found) return fail(CLOSED, 404);
  const hostId = found.page.userId;
  if (hostId === guest.id) return fail("This is your own booking page.", 409);
  const start = new Date(input.startsAt);

  const result = await db.transaction(async (tx) => {
    for (const id of [hostId, guest.id].sort()) await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${id}, 0))`);
    const [page] = await tx.select().from(bookingPage).where(eq(bookingPage.userId, hostId));
    if (!page?.enabled) return fail(CLOSED, 404);
    if (!page.lengths.includes(input.minutes)) return fail("Pick one of the listed lengths.");
    const [today] = await tx.select({ count: sql<number>`count(*)::int` }).from(booking)
      .where(and(eq(booking.guestId, guest.id), gte(booking.createdAt, new Date(now.getTime() - DAY_MS))));
    if ((today?.count ?? 0) >= BOOKINGS_PER_DAY) return fail("You have booked a lot today. Try again tomorrow.", 429);
    const [open] = await tx.select({ count: sql<number>`count(*)::int` }).from(booking)
      .where(and(eq(booking.guestId, guest.id), eq(booking.hostId, hostId), isNull(booking.cancelledAt), gt(booking.endsAt, now)));
    if ((open?.count ?? 0) >= OPEN_BOOKINGS_PER_HOST) return fail(`You already have ${open!.count} upcoming bookings with this person.`, 409);
    const around = [new Date(start.getTime() - DAY_MS), new Date(start.getTime() + DAY_MS)] as const;
    const hostBusy = await busyFor(tx, [hostId], ...around);
    if (!isOpenSlot(page, hostBusy, input.minutes, start, now)) return fail("That time is no longer open. Pick another.", 409);
    const end = new Date(start.getTime() + input.minutes * 60_000);
    const mine = await busyFor(tx, [guest.id], ...around);
    if (mine.some((item) => start.getTime() < item.end && item.start < end.getTime())) return fail("You already have a booking at that time.", 409);
    const [row] = await tx.insert(booking).values({
      hostId, guestId: guest.id, note: input.note, startsAt: start, endsAt: end,
      title: `${page.title}: ${found.host.name} and ${guest.name || "Member"}`.slice(0, 160),
    }).returning();
    return { ok: true as const, value: row!.id };
  });
  if (!result.ok) return result;
  const [created] = await listBookings(db, guest.id, now, result.value);
  return { ok: true, value: created! };
}

/** Bookings the person hosts or attends that have not ended. */
export async function listBookings(db: Db, userId: string, now = new Date(), id?: string): Promise<Booking[]> {
  const rows = await db.select().from(booking)
    .where(and(or(eq(booking.hostId, userId), eq(booking.guestId, userId)), gt(booking.endsAt, now), isNull(booking.cancelledAt), id ? eq(booking.id, id) : undefined))
    .orderBy(asc(booking.startsAt)).limit(100);
  return rows.map((row) => ({
    id: row.id, title: row.title, note: row.note, startsAt: row.startsAt.toISOString(), endsAt: row.endsAt.toISOString(),
    role: row.hostId === userId ? ("host" as const) : ("guest" as const),
  }));
}

/** Either side may cancel. Anyone else gets the same answer as for a booking that does not exist. */
export async function cancel(db: Db, userId: string, id: string, now = new Date()): Promise<Result<{ id: string }>> {
  const [row] = await db.update(booking).set({ cancelledAt: now, cancelledBy: userId })
    .where(and(eq(booking.id, id), or(eq(booking.hostId, userId), eq(booking.guestId, userId)), isNull(booking.cancelledAt), gt(booking.endsAt, now)))
    .returning({ id: booking.id });
  return row ? { ok: true, value: row } : fail("Booking not found.", 404);
}
