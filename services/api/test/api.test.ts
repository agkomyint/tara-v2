import { beforeAll, describe, expect, test } from "bun:test";

import { isOpenSlot, openSlots, type BookingRules } from "../src/booking/rules.ts";
import { DESKTOP, testApp, WEB } from "./harness.ts";

let app: (request: Request) => Promise<Response>;

beforeAll(async () => {
  app = await testApp();
});

type Init = { method?: string; body?: unknown; token?: string; cookie?: string; origin?: string };
let address = 0;
const call = (path: string, { method = "GET", body, token, cookie, origin }: Init = {}) => {
  const headers = new Headers({ "content-type": "application/json", "x-tara-ip": `10.0.0.${(address = (address + 1) % 250)}` });
  if (token) headers.set("authorization", `Bearer ${token}`);
  if (cookie) headers.set("cookie", cookie);
  if (origin) headers.set("origin", origin);
  return app(new Request(`${WEB}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }));
};

async function signUp(name: string) {
  const response = await call("/api/auth/sign-up/email", { method: "POST", origin: WEB, body: { name, email: `${name}@example.test`, password: "password-123456" } });
  expect(response.status).toBe(200);
  const cookie = response.headers.getSetCookie().map((value) => value.split(";")[0]).join("; ");
  return { cookie, token: response.headers.get("set-auth-token")! };
}

const page = {
  handle: "host-one", enabled: true, title: "Chat", note: "", timezone: "UTC", lengths: [30], bufferMinutes: 0, noticeHours: 0, daysAhead: 30,
  hours: [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, start: "00:00", end: "23:59" })),
};

describe("booking rules", () => {
  const rules: BookingRules = { timezone: "Asia/Yangon", hours: [{ day: 1, start: "09:00", end: "10:00" }], bufferMinutes: 0, noticeHours: 0, daysAhead: 14 };
  const now = new Date("2026-06-06T00:00:00Z");

  test("slots follow the host's own time zone", () => {
    const found = openSlots(rules, [], 30, now, new Date("2026-06-10T00:00:00Z"), now);
    expect(found.map((slot) => slot.toISOString())).toEqual(["2026-06-08T02:30:00.000Z", "2026-06-08T03:00:00.000Z"]);
  });

  test("a taken or off-grid time is not open", () => {
    const start = new Date("2026-06-08T02:30:00Z");
    expect(isOpenSlot(rules, [], 30, start, now)).toBe(true);
    expect(isOpenSlot(rules, [{ start: start.getTime(), end: start.getTime() + 1 }], 30, start, now)).toBe(false);
    expect(isOpenSlot(rules, [], 30, new Date("2026-06-08T02:40:00Z"), now)).toBe(false);
  });
});

describe("api", () => {
  type Account = Awaited<ReturnType<typeof signUp>>;
  let host: Account;
  let guest: Account;
  let other: Account;
  let slot: string;
  let bookingId: string;
  const slotsFor = async (token: string) => ((await (await call("/v1/booking/pages/host-one/slots?minutes=30", { token })).json()) as { slots: string[] }).slots;

  beforeAll(async () => {
    host = await signUp("host");
    guest = await signUp("guest");
    other = await signUp("other");
  });

  test("nothing under /v1 opens without sign-in", async () => {
    for (const path of ["/v1/me", "/v1/booking/page", "/v1/bookings", "/v1/booking/pages/host-one/slots?minutes=30"]) expect((await call(path)).status).toBe(401);
    expect((await call("/v1/me", { token: "made-up" })).status).toBe(401);
  });

  test("the same person signs in with a cookie or a token", async () => {
    expect(((await (await call("/v1/me", { cookie: host.cookie })).json()) as { user: { name: string } }).user.name).toBe("host");
    expect((await call("/v1/me", { token: host.token })).status).toBe(200);
    expect((await call("/v1/me", { token: "bad", cookie: host.cookie })).status).toBe(401);
  });

  test("a cookie write from another site is refused", async () => {
    expect((await call("/v1/booking/page", { method: "PUT", cookie: host.cookie, origin: "https://evil.example", body: page })).status).toBe(403);
    expect((await call("/v1/booking/page", { method: "PUT", cookie: host.cookie, body: page })).status).toBe(403);
    expect((await call("/v1/booking/page", { method: "PUT", cookie: host.cookie, origin: WEB, body: page })).status).toBe(200);
  });

  test("an address belongs to one person", async () => {
    expect((await call("/v1/booking/page", { method: "PUT", token: other.token, body: page })).status).toBe(409);
    expect((await call("/v1/booking/page", { method: "PUT", token: other.token, body: { ...page, handle: "x" } })).status).toBe(400);
  });

  test("only one of two people gets the same time", async () => {
    slot = (await slotsFor(guest.token))[2]!;
    const body = { startsAt: slot, minutes: 30, note: "hi" };
    const results = await Promise.all([guest, other].map((who) => call("/v1/booking/pages/host-one/bookings", { method: "POST", token: who.token, body })));
    expect(results.map((response) => response.status).sort()).toEqual([201, 409]);
    if (results[0]!.status !== 201) [guest, other] = [other, guest];
    bookingId = ((await results.find((response) => response.status === 201)!.json()) as { booking: { id: string } }).booking.id;
  });

  test("you cannot book yourself, and a stranger cannot see or cancel a booking", async () => {
    expect((await call("/v1/booking/pages/host-one/bookings", { method: "POST", token: host.token, body: { startsAt: slot, minutes: 30 } })).status).toBe(409);
    expect(((await (await call("/v1/bookings", { token: other.token })).json()) as { bookings: unknown[] }).bookings).toEqual([]);
    expect((await call(`/v1/bookings/${bookingId}/cancel`, { method: "POST", token: other.token })).status).toBe(404);
  });

  test("both sides see it, and cancelling frees the time", async () => {
    const mine = (await (await call("/v1/bookings", { token: host.token })).json()) as { bookings: { role: string }[] };
    expect(mine.bookings.map((item) => item.role)).toEqual(["host"]);
    expect((await call(`/v1/bookings/${bookingId}/cancel`, { method: "POST", token: guest.token })).status).toBe(200);
    expect(await slotsFor(guest.token)).toContain(slot);
  });

  test("a program signs in once the person approves its code", async () => {
    const start = (await (await call("/api/auth/device/code", { method: "POST", body: { client_id: "tara-cli" } })).json()) as { device_code: string; user_code: string };
    expect((await call("/api/auth/device/code", { method: "POST", body: { client_id: "someone-else" } })).status).toBe(400);
    expect((await call(`/api/auth/device?user_code=${start.user_code}`, { cookie: host.cookie })).status).toBe(200);
    expect((await call("/api/auth/device/approve", { method: "POST", cookie: host.cookie, origin: WEB, body: { userCode: start.user_code } })).status).toBe(200);
    const done = await call("/api/auth/device/token", { method: "POST", body: { grant_type: "urn:ietf:params:oauth:grant-type:device_code", device_code: start.device_code, client_id: "tara-cli" } });
    const { access_token } = (await done.json()) as { access_token: string };
    expect(((await (await call("/v1/me", { token: access_token })).json()) as { user: { name: string } }).user.name).toBe("host");
  });

  test("a signed-in person gets a short token the core can verify", async () => {
    expect((await call("/api/auth/token")).status).toBe(401);
    const { token } = (await (await call("/api/auth/token", { token: host.token })).json()) as { token: string };
    const keys = (await (await call("/api/auth/jwks")).json()) as { keys: Record<string, string>[] };
    const [head, payload, signature] = token.split(".") as [string, string, string];
    const decode = (part: string) => JSON.parse(Buffer.from(part, "base64url").toString());
    const jwk = keys.keys.find((key) => key.kid === decode(head).kid)!;
    const key = await crypto.subtle.importKey("jwk", jwk, { name: "Ed25519" }, false, ["verify"]);
    expect(await crypto.subtle.verify("Ed25519", key, Buffer.from(signature, "base64url"), Buffer.from(`${head}.${payload}`))).toBe(true);
    const claims = decode(payload);
    expect(claims).toMatchObject({ iss: "tara", aud: "tara-core" });
    expect(claims.sub).toMatch(/^[0-9a-f-]{36}$/);
    expect(claims.sid).toBeTruthy();
    expect(claims.email).toBeUndefined();
  });

  test("only the desktop origin gets cross-origin access", async () => {
    expect((await call("/health", { origin: DESKTOP })).headers.get("access-control-allow-origin")).toBe(DESKTOP);
    expect((await call("/health", { origin: "https://evil.example" })).headers.get("access-control-allow-origin")).toBeNull();
  });

  test("admin counts need the admin key and hold no personal data", async () => {
    expect((await call("/v1/admin/stats", { token: host.token })).status).toBe(401);
    const text = await (await call("/v1/admin/stats", { token: "test-admin-key-123456" })).text();
    expect(text).toContain("booking.create");
    expect(text).not.toContain("@example.test");
  });
});
