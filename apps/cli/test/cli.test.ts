import { createTaraApi, waitForDevice } from "@tara/sdk";
import { beforeAll, describe, expect, test } from "bun:test";

import { testApp, WEB } from "../../../services/api/test/harness.ts";
import { run } from "../src/commands.ts";
import type { Context } from "../src/context.ts";
import { clean } from "../src/format.ts";
import { checkBaseUrl, type Session } from "../src/session.ts";

let app: (request: Request) => Promise<Response>;
let address = 0;
const send = (input: string, init?: RequestInit) => {
  const headers = new Headers(init?.headers);
  headers.set("x-tara-ip", `10.1.0.${(address = (address + 1) % 250)}`);
  return app(new Request(input, { ...init, headers }));
};

/** What the website does for a signed-in person. */
async function browser(name: string) {
  const call = (path: string, body?: unknown, cookie = "", method = body ? "POST" : "GET") =>
    send(`${WEB}${path}`, { method, headers: { "content-type": "application/json", origin: WEB, cookie }, body: body ? JSON.stringify(body) : undefined });
  const response = await call("/api/auth/sign-up/email", { name, email: `${name}@example.test`, password: "password-123456" });
  const cookie = response.headers.getSetCookie().map((value) => value.split(";")[0]).join("; ");
  return {
    call: (path: string, body?: unknown, method?: string) => call(path, body, cookie, method),
    async approve(userCode: string) {
      expect((await call(`/api/auth/device?user_code=${userCode}`, undefined, cookie)).status).toBe(200);
      expect((await call("/api/auth/device/approve", { userCode }, cookie)).status).toBe(200);
    },
  };
}

function terminal(person: Awaited<ReturnType<typeof browser>>) {
  let session: Session | null = null;
  const lines: string[] = [];
  const answers: string[] = [];
  const context: Context = {
    baseUrl: WEB,
    store: { load: async () => session, save: async (next) => void (session = next), clear: async () => void (session = null) },
    api: (token) => createTaraApi({ baseUrl: WEB, token, fetch: send }),
    async waitForDevice(api, login) {
      await person.approve(login.user_code);
      return waitForDevice(api, "tara-cli", { ...login, interval: 0.001 });
    },
    out: (line) => lines.push(line),
    ask: async () => answers.shift() ?? null,
  };
  return { context, lines, answers, text: () => lines.splice(0).join("\n") };
}

beforeAll(async () => {
  app = await testApp();
});

describe("tara cli", () => {
  test("signs in with a device code, books through the menus, cancels, signs out", async () => {
    const host = await browser("hostperson");
    const saved = await host.call("/v1/booking/page", {
      handle: "cli-host", enabled: true, title: "Chat", note: "", timezone: "UTC", lengths: [30], bufferMinutes: 0, noticeHours: 0, daysAhead: 30,
      hours: [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, start: "00:00", end: "23:59" })),
    }, "PUT");
    expect(saved.status).toBe(200);

    const guest = terminal(await browser("guestperson"));
    expect(await run(["bookings"], guest.context)).toBe(1);
    expect(guest.text()).toContain("tara login");

    expect(await run(["login"], guest.context)).toBe(0);
    expect(guest.text()).toContain("Signed in as guestperson@example.test");

    guest.answers.push("2", "cli-host", "1", "hello", "y", "q");
    expect(await run(["tui"], guest.context)).toBe(0);
    expect(guest.text()).toContain("Booked:");

    expect(await run(["bookings"], guest.context)).toBe(0);
    const id = /id (\S+)$/m.exec(guest.text())![1];
    expect(await run(["cancel", id], guest.context)).toBe(0);
    expect(await run(["bookings"], guest.context)).toBe(0);
    expect(guest.text()).toContain("Nothing booked.");

    const old = await guest.context.store.load();
    expect(await run(["logout"], guest.context)).toBe(0);
    expect(await guest.context.store.load()).toBeNull();
    // The token itself stops working, not only the file.
    await guest.context.store.save(old!);
    guest.text();
    expect(await run(["whoami"], guest.context)).toBe(1);
    expect(guest.text()).toContain("sign-in ended");
  });

  test("a token is never sent to another server, or over plain http", async () => {
    const other = terminal(await browser("thirdperson"));
    await other.context.store.save({ baseUrl: "https://elsewhere.example", token: "secret" });
    expect(await run(["whoami"], other.context)).toBe(1);
    expect(other.text()).toContain("Not signed in");
    expect(() => checkBaseUrl("http://api.example.com")).toThrow();
    expect(checkBaseUrl("http://127.0.0.1:4871/x")).toBe("http://127.0.0.1:4871");
  });

  test("text from other people cannot control the terminal", () => {
    expect(clean("a\u001b[2Jb\nc‮d")).toBe("a [2Jb c d");
  });
});
