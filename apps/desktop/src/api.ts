import { createTaraApi } from "@tara/sdk";

declare const __API_URL__: string;

// To do before release: keep the token in the system keychain instead of the app's local storage.
const KEY = "tara.token";
export const token = {
  get: () => localStorage.getItem(KEY),
  set: (value: string) => localStorage.setItem(KEY, value),
  clear: () => localStorage.removeItem(KEY),
};

export const api = createTaraApi({ baseUrl: __API_URL__, token: token.get });
export const errorText = (problem: unknown) => (problem instanceof Error ? problem.message : String(problem));
export const when = (iso: string) =>
  new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
