import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

export type Session = { baseUrl: string; token: string };
export type SessionStore = { load(): Promise<Session | null>; save(session: Session): Promise<void>; clear(): Promise<void> };

/** A token travels only over https, or to this computer. */
export function checkBaseUrl(value: string): string {
  const url = new URL(value);
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.protocol !== "https:" && !(local && url.protocol === "http:")) throw new Error("The API address must start with https://");
  return url.origin;
}

/** A deployed address serves both. On this computer the core has a port of its own. */
export function coreUrlFor(apiUrl: string) {
  const url = new URL(apiUrl);
  if (url.port !== "4871") return url.origin;
  url.port = "4870";
  return url.origin;
}

/** The token lives in the person's own config folder, readable by them only. */
export function fileSession(path = join(process.env.TARA_CONFIG_DIR ?? join(homedir(), ".config", "tara"), "session.json")): SessionStore {
  return {
    async load() {
      try {
        const data = JSON.parse(await readFile(path, "utf8")) as Partial<Session>;
        return data.baseUrl && data.token ? { baseUrl: data.baseUrl, token: data.token } : null;
      } catch {
        return null;
      }
    },
    async save(session) {
      await mkdir(dirname(path), { recursive: true, mode: 0o700 });
      await writeFile(path, JSON.stringify(session), { mode: 0o600 });
    },
    clear: () => rm(path, { force: true }),
  };
}
