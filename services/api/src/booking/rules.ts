/** Pure booking rules, carried over from v1. */
export const BOOKING_LENGTHS = [15, 30, 45, 60, 90, 120];
/** How many open bookings one person can hold with the same host, so nobody fills a calendar. */
export const OPEN_BOOKINGS_PER_HOST = 3;
export const BOOKINGS_PER_DAY = 10;

export type Hours = { day: number; start: string; end: string };
export type BookingRules = { timezone: string; hours: readonly Hours[]; bufferMinutes: number; noticeHours: number; daysAhead: number };
export type Busy = { start: number; end: number };

const formatters = new Map<string, Intl.DateTimeFormat>();
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** Weekday (0 = Sunday) and minutes since midnight of `at` in `zone`. Formatters are cached; this runs for every slot. */
export function zonedTime(at: number, zone: string): { day: number; minutes: number } {
  let format = formatters.get(zone);
  if (!format) {
    format = new Intl.DateTimeFormat("en-US", { timeZone: zone, weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
    formatters.set(zone, format);
  }
  const parts = format.formatToParts(at);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return { day: DAYS.indexOf(get("weekday")), minutes: Number(get("hour")) * 60 + Number(get("minute")) };
}

const toMinutes = (clock: string) => {
  const [hours, minutes] = clock.split(":").map(Number);
  return hours! * 60 + minutes!;
};

/** Slots start on the quarter hour for 15- and 45-minute meetings, otherwise on the half hour. */
export const slotStep = (minutes: number) => (minutes % 30 === 0 ? 30 : 15);

/** True when the whole meeting sits inside one of the weekly windows, in the host's zone. */
function inHours(rules: BookingRules, start: number, minutes: number): boolean {
  const at = zonedTime(start, rules.timezone);
  const endAt = zonedTime(start + minutes * 60_000 - 1, rules.timezone);
  // A meeting that crosses midnight, or a daylight-saving jump, never fits a single window.
  if (endAt.day !== at.day) return false;
  return rules.hours.some((slot) => slot.day === at.day && toMinutes(slot.start) <= at.minutes && at.minutes + minutes <= toMinutes(slot.end));
}

/** Open start times: inside the weekly hours, after the notice period, within the days ahead, and clear of other bookings. */
export function openSlots(rules: BookingRules, busy: readonly Busy[], minutes: number, from: Date, to: Date, now = new Date(), max = 400): Date[] {
  const stepMs = slotStep(minutes) * 60_000;
  const length = minutes * 60_000;
  const buffer = rules.bufferMinutes * 60_000;
  const earliest = Math.max(from.getTime(), now.getTime() + rules.noticeHours * 3_600_000);
  const latest = Math.min(to.getTime(), now.getTime() + rules.daysAhead * 86_400_000);
  const out: Date[] = [];
  for (let start = Math.ceil(earliest / stepMs) * stepMs; start + length <= latest && out.length < max; start += stepMs) {
    if (!inHours(rules, start, minutes)) continue;
    const end = start + length;
    if (busy.some((item) => start < item.end + buffer && item.start - buffer < end)) continue;
    out.push(new Date(start));
  }
  return out;
}

/** True when this exact start is one of the open slots. Used to check a booking again on the server. */
export function isOpenSlot(rules: BookingRules, busy: readonly Busy[], minutes: number, start: Date, now = new Date()): boolean {
  if (start.getTime() % (slotStep(minutes) * 60_000) !== 0) return false;
  return openSlots(rules, busy, minutes, start, new Date(start.getTime() + minutes * 60_000), now, 1).some((slot) => slot.getTime() === start.getTime());
}
