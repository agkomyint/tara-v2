/** Where to go after sign-in: only a path on this site, never another one. */
export function safeNext(value: unknown, fallback = "/chat"): string {
  return typeof value === "string" && /^\/(?![/\\])[^\\\u0000-\u001f]*$/.test(value) ? value : fallback;
}
