import type { createTaraModels, DeviceLogin, TaraAccount, TaraApi, TaraApps, TaraChat } from "@tara/sdk";

import type { SessionStore } from "./session.ts";

/** Everything a command touches, so tests can run commands without a terminal or a network. */
export type Context = {
  baseUrl: string;
  store: SessionStore;
  api(token: () => string | null): TaraApi;
  /** Orbit's apps, on the core. */
  apps(token: () => Promise<string>): TaraApps;
  /** The models, on the core. */
  models(token: () => Promise<string>): ReturnType<typeof createTaraModels>;
  /** Chats, on the core. */
  chat(token: () => Promise<string>): TaraChat;
  /** Credit and use, on the core. */
  account(token: () => Promise<string>): TaraAccount;
  waitForDevice(api: TaraApi, login: DeviceLogin): Promise<string>;
  out(line: string): void;
  /** Null when there is no more input. */
  ask(question: string): Promise<string | null>;
};

/** An API client holding the saved token, only if it was issued by the same server. */
export async function signedApi(context: Context): Promise<TaraApi> {
  const session = await context.store.load();
  const token = session?.baseUrl === context.baseUrl ? session.token : null;
  if (!token) throw new Error("Not signed in. Run: tara login");
  return context.api(() => token);
}
