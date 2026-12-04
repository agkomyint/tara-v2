import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

/** Pinned to `en` so the server and the browser format alike and hydration never mismatches. */
const numberFormat = new Intl.NumberFormat("en");
export function formatNumber(value: number): string {
  return numberFormat.format(value);
}
