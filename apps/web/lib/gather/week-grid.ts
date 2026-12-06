/** A weekly window: day 0 is Sunday, times are `HH:MM`. */
export type SocialSlot = { day: number; start: string; end: string };

/** Browser- and server-safe. Free times as a tap grid: seven days, three parts of the day. */
export const DAY_PARTS = [
  { key: "morning", label: "Morning", start: "08:00", end: "12:00" },
  { key: "afternoon", label: "Afternoon", start: "12:00", end: "17:00" },
  { key: "evening", label: "Evening", start: "17:00", end: "21:00" },
] as const;

export type DayPart = (typeof DAY_PARTS)[number]["key"];
/** `${day}-${part}`, day 0 = Sunday. */
export type Cell = `${number}-${DayPart}`;

export const cellKey = (day: number, part: DayPart): Cell => `${day}-${part}`;

/** A cell is on when any saved window overlaps it. */
export function cellsFromSlots(slots: readonly SocialSlot[]): Set<Cell> {
  const cells = new Set<Cell>();
  for (const slot of slots) for (const part of DAY_PARTS) if (slot.start < part.end && part.start < slot.end) cells.add(cellKey(slot.day, part.key));
  return cells;
}

/** Turn cells back into windows, joining parts that touch on the same day. */
export function slotsFromCells(cells: ReadonlySet<Cell>): SocialSlot[] {
  const slots: SocialSlot[] = [];
  for (let day = 0; day < 7; day++) {
    let open: SocialSlot | null = null;
    for (const part of DAY_PARTS) {
      if (!cells.has(cellKey(day, part.key))) { open = null; continue; }
      if (open && open.end === part.start) open.end = part.end;
      else { open = { day, start: part.start, end: part.end }; slots.push(open); }
    }
  }
  return slots;
}

const SHORT_DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** "Sat morning, Sun evening and 2 more" for the sentence. */
export function describeCells(cells: ReadonlySet<Cell>): string {
  const labels: string[] = [];
  for (const day of [1, 2, 3, 4, 5, 6, 0]) for (const part of DAY_PARTS) if (cells.has(cellKey(day, part.key))) labels.push(`${SHORT_DAYS[day]} ${part.key}`);
  if (!labels.length) return "";
  return labels.length <= 2 ? labels.join(" and ") : `${labels.slice(0, 2).join(", ")} and ${labels.length - 2} more`;
}
