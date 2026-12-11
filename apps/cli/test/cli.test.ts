import { createTaraAccount, createTaraApi, createTaraApps, createTaraChat, createTaraModels, waitForDevice } from "@tara/sdk";
import { beforeAll, describe, expect, test } from "bun:test";

import { testApp, WEB } from "../../../services/api/test/harness.ts";
import { actionInput, parseArgs } from "../src/actions.ts";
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

/** A stand-in for the core: what it was asked, and what it answers. */
const asked: { method: string; path: string; headers: Headers; body: unknown }[] = [];
const spaces = {
  app: "spaces", name: "Spaces", description: "Places to hold things", keywords: ["share"],
  actions: [
    { name: "create", description: "Make one.", ask_first: false, input_schema: { required: ["name"], properties: { name: { type: "string" }, canUpload: { type: "boolean" } } } },
    { name: "access", description: "Change who may come in.", ask_first: true, input_schema: { required: ["space"], properties: { space: { type: "string" }, door: { type: "string" } } } },
  ],
};
let view: unknown;
const chatStyle: Record<string, unknown> = {};
const core = async (input: string, init?: RequestInit) => {
  const { pathname, search } = new URL(input);
  const method = init?.method ?? "GET";
  const headers = new Headers(init?.headers);
  asked.push({ method, path: pathname + search, headers, body: init?.body ? JSON.parse(String(init.body)) : undefined });
  if (pathname === "/v1/apps") return Response.json({ apps: search === "?q=rockets" ? [] : [spaces] });
  if (pathname === "/v1/apps/spaces") return Response.json(spaces);
  if (pathname.startsWith("/v1/apps/spaces/")) return Response.json({ result: { name: "Wall\u001b[2J\u009b" }, show: { app: "spaces", id: "wall" } });
  if (pathname.startsWith("/v1/apps/")) return Response.json({ error: { message: "There is no such app" } }, { status: 404 });
  if (pathname === "/v1/models") return Response.json({ data: [
    { id: "an-embedder", kind: "embedding", pricing: { per: "million", unit: "tokens", input_usd: "0.02", output_usd: "0" } },
    { id: "first-model", kind: "chat", pricing: { per: "million", unit: "tokens", input_usd: "1", output_usd: "2" } },
  ] });
  if (pathname === "/v1/chat-style") {
    if (method === "PUT") Object.assign(chatStyle, JSON.parse(String(init?.body)));
    return Response.json({ style: chatStyle });
  }
  if (pathname === "/v1/search") return Response.json({ results: [{ title: "Rust[2J", url: "https://rust-lang.org", content: "" }], billed: { requests: 1, millicredits: 5 } });
  if (pathname.endsWith("/turns")) return Response.json({}, { status: 202 });
  return Response.json(view);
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
    apps: (token) => createTaraApps({ baseUrl: WEB, token, fetch: core }),
    chat: (token) => createTaraChat({ baseUrl: WEB, token, fetch: core }),
    account: (token) => createTaraAccount({ baseUrl: WEB, token, fetch: core }),
    models: (token) => createTaraModels({ baseUrl: WEB, token, fetch: core }),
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

  test("a list of words can be typed with commas", () => {
    const send = { name: "send", description: "", ask_first: true, input_schema: { properties: { to: { type: "array", items: { type: "string" } }, body: { type: "string" } }, required: ["to", "body"] } };
    expect(actionInput(send, parseArgs(["ada, bo", "hi there"]))).toEqual({ to: ["ada", "bo"], body: "hi there" });
    expect(actionInput(send, parseArgs(['["ada"]', "hi"]))).toEqual({ to: ["ada"], body: "hi" });
  });

  test("lists, searches and runs app actions, and asks before what needs a yes", async () => {
    const me = terminal(await browser("appsperson"));
    expect(await run(["login"], me.context)).toBe(0);
    me.text();
    asked.length = 0;

    expect(await run(["apps"], me.context)).toBe(0);
    expect(me.text()).toContain("Places to hold things");
    expect(await run(["apps", "rockets"], me.context)).toBe(0);
    expect(me.text()).toContain("No app matches");
    expect(await run(["spaces"], me.context)).toBe(0);
    expect(me.text()).toContain("tara spaces create <name> [--can-upload]");
    // The core gets the short-lived token bought with the sign-in, not the sign-in itself.
    expect(asked.at(-1)!.headers.get("authorization")!.split(".")).toHaveLength(3);

    expect(await run(["spaces", "create", "Photo wall", "--can-upload", "--json", "--key", "k1"], me.context)).toBe(0);
    expect(asked.at(-1)).toMatchObject({ method: "POST", path: "/v1/apps/spaces/create", body: { name: "Photo wall", canUpload: true } });
    expect(asked.at(-1)!.headers.get("idempotency-key")).toBe("k1");
    expect(asked.at(-1)!.headers.get("tara-confirm")).toBeNull();
    const printed = me.text();
    expect(printed).not.toContain("\u009b");
    expect(JSON.parse(printed)).toMatchObject({ show: { app: "spaces", id: "wall" } });

    // No yes, no call: with --json nobody can be asked, and at the prompt anything but y is no.
    const before = () => asked.filter((request) => request.method === "POST").length;
    const posts = before();
    expect(await run(["spaces", "access", "wall", "--door", "public", "--json"], me.context)).toBe(1);
    expect(JSON.parse(me.text()).error.message).toContain("--yes");
    me.answers.push("n");
    expect(await run(["spaces", "access", "wall"], me.context)).toBe(1);
    expect(before()).toBe(posts);
    me.answers.push("y");
    expect(await run(["spaces", "access", "wall"], me.context)).toBe(0);
    expect(asked.at(-1)!.headers.get("tara-confirm")).toBe("yes");

    me.text();
    expect(await run(["spaces", "create", "--colour", "red"], me.context)).toBe(1);
    expect(me.text()).toContain("no --colour");
    expect(await run(["rockets", "launch"], me.context)).toBe(1);
    expect(me.text()).toContain("Unknown command: rockets");
  });

  test("hands over a job and reads how it went", async () => {
    const me = terminal(await browser("jobsperson"));
    expect(await run(["login"], me.context)).toBe(0);
    me.text();
    asked.length = 0;

    expect(await run(["do", "make a photo wall", "--yes"], me.context)).toBe(1);
    expect(asked).toHaveLength(0);

    me.text();
    expect(await run(["do", "make a photo wall"], me.context)).toBe(0);
    const sent = asked.at(-1)!;
    expect(sent.body).toMatchObject({ text: "make a photo wall", model: "first-model", ask: true });
    expect(me.text()).toContain(`tara status ${sent.path.split("/")[3]}`);

    view = {
      id: "c1", title: "Photo wall",
      messages: [{ id: "1", turn: "t1", role: "assistant", text: "Made it.\nOne thing left.", tools: ["create_space"] }],
      turns: [{ id: "t1", status: "waiting", error: null, agents: [], asks: [{ call: "a", state: "open", kind: "approval", tool: "set_space_access", arguments: { door: "public" } }] }],
    };
    expect(await run(["status", "c1"], me.context)).toBe(0);
    const report = me.text();
    for (const part of ["Needs you: Photo wall", "Used: create_space", "One thing left.", "set_space_access", "24 hours"]) expect(report).toContain(part);

    // Watching says each step and stops when the person is needed.
    expect(await run(["status", "--watch", "c1"], me.context)).toBe(0);
    const watched = me.text();
    expect(watched).toContain("  · create_space");
    expect(watched).toContain("Needs you: Photo wall");
    expect(await run(["status", "--watch"], me.context)).toBe(1);
  });

  test("keeps the chat style the web uses", async () => {
    const me = terminal(await browser("styleperson"));
    expect(await run(["login"], me.context)).toBe(0);
    expect(await run(["style"], me.context)).toBe(0);
    expect(me.text()).toContain("Chat style: classic");
    expect(await run(["style", "ghost"], me.context)).toBe(0);
    expect(chatStyle).toMatchObject({ tools: "off", reasoning: "off" });
    expect(await run(["style", "set", "time", "on"], me.context)).toBe(0);
    expect(asked.at(-1)).toMatchObject({ method: "PUT", path: "/v1/chat-style", body: { time: true } });
    expect(me.text()).toContain("your own mix");
    for (const wrong of [["style", "loud"], ["style", "set", "tools", "all"], ["style", "set", "theme", "dark"]]) {
      expect(await run(wrong, me.context)).toBe(1);
    }
    expect(me.text()).toContain("tools can be: details|names|off");
  });

  test("lists models with their prices and searches the web", async () => {
    const me = terminal(await browser("modelsperson"));
    expect(await run(["login"], me.context)).toBe(0);
    me.text();

    expect(await run(["models"], me.context)).toBe(0);
    expect(me.text()).toContain("an-embedder  $0.02 in, $0 out, per million tokens");
    asked.length = 0;
    expect(await run(["search", "rust", "lang"], me.context)).toBe(0);
    expect(asked.at(-1)?.path).toBe("/v1/search?q=rust+lang");
    const found = me.text();
    expect(found).toContain("https://rust-lang.org");
    expect(found).not.toContain("");
  });
});
