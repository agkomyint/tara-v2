export { cn } from "@tara/ui/utils";

/** Pinned to `en` so the server and the browser format alike and hydration never mismatches. */
const numberFormat = new Intl.NumberFormat("en");
export function formatNumber(value: number): string {
  return numberFormat.format(value);
}
