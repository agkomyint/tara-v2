/** Date helpers for the calendar screen, all in the viewer's local time. */

/** `2026-05-07` for a date in local time. */
export const dayKey = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;

/** The local date for a `YYYY-MM-DD` key, at midnight. */
export function fromDayKey(key: string): Date {
  const [year, month, day] = key.split("-").map(Number);
  return new Date(year, month - 1, day);
}

/** Six weeks of days, Monday first, covering the month that holds `anchor`. */
export function monthGrid(anchor: Date): Date[] {
  const first = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
  const offset = (first.getDay() + 6) % 7;
  return Array.from({ length: 42 }, (_, index) => new Date(first.getFullYear(), first.getMonth(), 1 - offset + index));
}

/** Items by each local day they touch. One that ends exactly at midnight does not spill into the next day. */
export function byDay<T extends { startsAt: string; endsAt: string }>(items: readonly T[]): Map<string, T[]> {
  const days = new Map<string, T[]>();
  for (const item of items) {
    const start = new Date(item.startsAt);
    const end = new Date(Math.max(Date.parse(item.endsAt) - 1, start.getTime()));
    for (let day = new Date(start.getFullYear(), start.getMonth(), start.getDate()); day <= end; day = new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1)) {
      const key = dayKey(day);
      days.set(key, [...(days.get(key) ?? []), item]);
    }
  }
  return days;
}

/** The value for `<input type="time">`, such as `09:30`. */
export const timeValue = (date: Date) => `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;

/** A local day and `HH:MM` as an exact moment, or null if either is malformed. */
export function atLocal(day: string, time: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return null;
  const [hours, minutes] = time.split(":").map(Number);
  const date = fromDayKey(day);
  date.setHours(hours, minutes, 0, 0);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** The next half hour after `now`, as the default start of something new on `day`. */
export function defaultStart(day: string, now = new Date()): string {
  if (day !== dayKey(now)) return "09:00";
  const next = new Date(Math.ceil((now.getTime() + 60_000) / 1_800_000) * 1_800_000);
  return next.getDate() === now.getDate() ? timeValue(next) : "23:30";
}
