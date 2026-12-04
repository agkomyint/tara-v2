/** Times are stored in UTC and shown in the reader's own zone. */
export const dayLabel = (iso: string) => new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric" }).format(new Date(iso));
export const timeLabel = (iso: string) => new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
export const localZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

export function byDay(slots: readonly string[]): [string, string[]][] {
  const days = new Map<string, string[]>();
  for (const slot of slots) days.set(dayLabel(slot), [...(days.get(dayLabel(slot)) ?? []), slot]);
  return [...days];
}
