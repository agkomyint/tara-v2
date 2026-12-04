const numbers = new Intl.NumberFormat("en");
const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 3 });
const times = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short" });

export const count = (value: number) => numbers.format(value);

/** Credit is whole units, 1000 to a dollar. */
export const dollars = (units: number) => money.format(units / 1000);

export const when = (iso: string) => times.format(new Date(iso));

export const millis = (ms: number) => (ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`);

/** Dollars typed by a person into units, or null. At most three decimals, so nothing is rounded away. */
export function units(typed: string): number | null {
  const match = /^(\d{1,6})(?:\.(\d{1,3}))?$/.exec(typed.trim());
  if (!match) return null;
  const value = Number(match[1]) * 1000 + Number((match[2] ?? "").padEnd(3, "0"));
  return value > 0 ? value : null;
}
