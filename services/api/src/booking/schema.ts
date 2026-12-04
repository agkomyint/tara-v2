import { z } from "zod";

import { BOOKING_LENGTHS } from "./rules.ts";

const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use HH:MM.");
const zone = z.string().max(60).refine((value) => {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}, "Unknown time zone.");

export const pageSchema = z.strictObject({
  handle: z.string().trim().toLowerCase().regex(/^[a-z0-9](?:[a-z0-9-]{1,38})[a-z0-9]$/, "3 to 40 letters, digits or hyphens."),
  enabled: z.boolean(),
  title: z.string().trim().min(1).max(80),
  note: z.string().max(500),
  timezone: zone,
  hours: z.array(z.strictObject({ day: z.int().min(0).max(6), start: clock, end: clock }).refine((slot) => slot.start < slot.end, "End must be after start.")).max(21),
  lengths: z.array(z.int().refine((value) => BOOKING_LENGTHS.includes(value), "Unsupported length.")).min(1).max(BOOKING_LENGTHS.length),
  bufferMinutes: z.int().min(0).max(120),
  noticeHours: z.int().min(0).max(168),
  daysAhead: z.int().min(1).max(90),
});

export const bookSchema = z.strictObject({
  startsAt: z.iso.datetime(),
  minutes: z.int(),
  note: z.string().max(1000).default(""),
});
