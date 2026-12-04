import { beforeAll, describe, expect, test } from "bun:test";
import { createHash, createSign, generateKeyPairSync, randomBytes, type KeyObject } from "node:crypto";

import { HQ, testServer, WEB } from "./harness.ts";

let server: Awaited<ReturnType<typeof testServer>>;
beforeAll(async () => {
  server = await testServer();
});

const sha256 = (data: string | Buffer) => createHash("sha256").update(data).digest();
const b64 = (data: Buffer) => data.toString("base64url");

// Just enough CBOR for what an authenticator sends.
function cbor(value: number | string | Buffer | Map<number | string, unknown>): Buffer {
  const head = (major: number, n: number) => (n < 24 ? Buffer.from([(major << 5) | n]) : n < 256 ? Buffer.from([(major << 5) | 24, n]) : Buffer.from([(major << 5) | 25, n >> 8, n & 255]));
  if (typeof value === "number") return value >= 0 ? head(0, value) : head(1, -1 - value);
  if (typeof value === "string") return Buffer.concat([head(3, Buffer.byteLength(value)), Buffer.from(value)]);
  if (Buffer.isBuffer(value)) return Buffer.concat([head(2, value.length), value]);
  return Buffer.concat([head(5, value.size), ...[...value].flatMap(([k, v]) => [cbor(k), cbor(v as Buffer)])]);
}

/** A passkey kept in memory, answering the way a real one does. */
class Device {
  private id = randomBytes(16);
  private key: KeyObject;
  private point: { x: Buffer; y: Buffer };
  private count = 0;
  constructor() {
    const pair = generateKeyPairSync("ec", { namedCurve: "P-256" });
    this.key = pair.privateKey;
    const jwk = pair.publicKey.export({ format: "jwk" });
    this.point = { x: Buffer.from(jwk.x!, "base64url"), y: Buffer.from(jwk.y!, "base64url") };
  }
  private data(flags: number) {
    const count = Buffer.alloc(4);
    count.writeUInt32BE(++this.count);
    return Buffer.concat([sha256(new URL(HQ).hostname), Buffer.from([flags]), count]);
  }
  private client(type: string, challenge: string, origin: string) {
    return Buffer.from(JSON.stringify({ type, challenge, origin }));
  }
  register(challenge: string, origin = HQ) {
    const cose = cbor(new Map<number, number | Buffer>([[1, 2], [3, -7], [-1, 1], [-2, this.point.x], [-3, this.point.y]]));
    const authData = Buffer.concat([this.data(0x45), Buffer.alloc(16), Buffer.from([0, this.id.length]), this.id, cose]);
    const attestation = cbor(new Map<string, unknown>([["fmt", "none"], ["attStmt", new Map()], ["authData", authData]]));
    return { id: b64(this.id), rawId: b64(this.id), type: "public-key", clientExtensionResults: {}, response: { clientDataJSON: b64(this.client("webauthn.create", challenge, origin)), attestationObject: b64(attestation), transports: ["internal"] } };
  }
  assert(challenge: string) {
    const authData = this.data(0x05);
    const clientData = this.client("webauthn.get", challenge, HQ);
    const signature = createSign("sha256").update(Buffer.concat([authData, sha256(clientData)])).sign(this.key);
    return { id: b64(this.id), rawId: b64(this.id), type: "public-key", clientExtensionResults: {}, response: { clientDataJSON: b64(clientData), authenticatorData: b64(authData), signature: b64(signature) } };
  }
}

let address = 0;
/** One browser: it keeps its cookies between calls. */
class Browser {
  jar = new Map<string, string>();
  async call(path: string, body?: unknown, { origin = HQ, base = "/api/hq-auth" } = {}) {
    const headers = new Headers({ origin, "x-tara-ip": `10.1.${(address = (address + 1) % 60000) >> 8}.${address & 255}` });
    if (body !== undefined) headers.set("content-type", "application/json");
    if (this.jar.size) headers.set("cookie", [...this.jar].map(([k, v]) => `${k}=${v}`).join("; "));
    const response = await server.app(new Request(`${HQ}${base}${path}`, { method: body === undefined ? "GET" : "POST", headers, body: body === undefined ? undefined : JSON.stringify(body) }));
    for (const line of response.headers.getSetCookie()) {
      const [name, value] = line.split(";")[0]!.split(/=(.*)/s) as [string, string];
      if (value) this.jar.set(name, value);
      else this.jar.delete(name);
    }
    return { status: response.status, cookies: response.headers.getSetCookie(), body: (await response.json().catch(() => null)) as Record<string, any> | null };
  }
  async register(device: Device, invite?: string, origin = HQ) {
    const options = await this.call(`/passkey/generate-register-options${invite ? `?context=${invite}` : ""}`);
    if (options.status !== 200) return options;
    return this.call("/passkey/verify-registration", { response: device.register(options.body!.challenge, origin), createSession: true });
  }
  async signIn(device: Device) {
    const options = await this.call("/passkey/generate-authenticate-options");
    return this.call("/passkey/verify-authentication", { response: device.assert(options.body!.challenge) });
  }
  async who() {
    return (await this.call("/get-session")).body?.user?.email as string | undefined;
  }
}

const query = async <T>(text: string, values: unknown[] = []) => (await server.pglite.query<T>(text, values)).rows;
const count = async (table: string) => (await query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table}`))[0]!.n;

/** What the core does when someone is added: a staff row and a link. */
async function invite(email: string, minutes = 60) {
  await query("INSERT INTO core.staff (email) VALUES ($1) ON CONFLICT (email) DO NOTHING", [email]);
  const token = b64(randomBytes(32));
  await query("INSERT INTO core.hq_invite (token_hash, email, expires_at) VALUES ($1, $2, now() + make_interval(mins => $3))", [sha256(token).toString("hex"), email, minutes]);
  return token;
}

describe("HQ sign-in", () => {
  test("an invite registers a passkey once, and the passkey signs in to HQ only", async () => {
    const link = await invite("ada@example.test");
    const browser = new Browser();
    const device = new Device();
    const registered = await browser.register(device, link);
    expect(registered.status).toBe(200);
    expect(registered.body!.session.token).toBeUndefined();
    const cookie = registered.cookies.find((line) => line.startsWith("tara-hq.session_token="))!;
    expect(cookie).toContain("HttpOnly");
    expect(cookie.toLowerCase()).toContain("samesite=strict");
    expect(cookie.toLowerCase()).not.toContain("domain=");
    expect(await browser.who()).toBe("ada@example.test");
    expect(await count("public.hq_session")).toBe(1);
    expect(await count("public.session")).toBe(0);

    // The main site does not accept this session, as a cookie or as a bearer token.
    const token = decodeURIComponent(browser.jar.get("tara-hq.session_token")!).split(".")[0]!;
    for (const headers of [{ authorization: `Bearer ${token}` }, { authorization: `Bearer ${decodeURIComponent(browser.jar.get("tara-hq.session_token")!)}` }]) {
      expect((await server.app(new Request(`${WEB}/v1/me`, { headers }))).status).toBe(401);
    }

    expect((await new Browser().register(new Device(), link)).status).toBe(403);

    const again = new Browser();
    expect((await again.signIn(device)).status).toBe(200);
    expect(await again.who()).toBe("ada@example.test");
  });

  test("no passkey without a good invite", async () => {
    expect((await new Browser().register(new Device())).status).toBe(403);
    expect((await new Browser().register(new Device(), "made-up")).status).toBe(403);
    expect((await new Browser().register(new Device(), await invite("late@example.test", -1))).status).toBe(403);
    const removed = await invite("gone@example.test");
    await query("UPDATE core.staff SET active = false WHERE email = 'gone@example.test'");
    expect((await new Browser().register(new Device(), removed)).status).toBe(403);
    // A passkey made for another site is refused.
    expect((await new Browser().register(new Device(), await invite("fish@example.test"), "https://evil.example")).status).not.toBe(200);
  });

  test("removed staff cannot sign in again", async () => {
    const device = new Device();
    expect((await new Browser().register(device, await invite("bob@example.test"))).status).toBe(200);
    await query("UPDATE core.staff SET active = false WHERE email = 'bob@example.test'");
    const browser = new Browser();
    expect((await browser.signIn(device)).status).toBe(403);
    expect(await browser.who()).toBeUndefined();
  });

  test("a second passkey needs a fresh sign-in, and the only one cannot be removed", async () => {
    const browser = new Browser();
    expect((await browser.register(new Device(), await invite("cal@example.test"))).status).toBe(200);
    const only = (await browser.call("/passkey/list-user-passkeys")).body as unknown as { id: string }[];
    expect((await browser.call("/passkey/delete-passkey", { id: only[0]!.id })).status).toBe(403);
    // Someone signed in cannot use a link, which would act on the wrong person.
    expect((await browser.register(new Device(), await invite("dee@example.test"))).status).toBe(403);

    expect((await browser.register(new Device())).status).toBe(200);
    expect((await browser.call("/passkey/list-user-passkeys")).body as unknown).toHaveLength(2);

    await query("UPDATE public.hq_session SET created_at = now() - interval '20 minutes'");
    expect((await browser.register(new Device())).status).toBe(403);
    expect((await browser.call("/passkey/delete-passkey", { id: only[0]!.id })).status).toBe(403);
  });

  test("a new link replaces the old passkeys and sessions", async () => {
    const old = new Device();
    const first = new Browser();
    expect((await first.register(old, await invite("eve@example.test"))).status).toBe(200);
    expect((await new Browser().register(new Device(), await invite("eve@example.test"))).status).toBe(200);
    expect(await first.who()).toBeUndefined();
    expect((await new Browser().signIn(old)).status).not.toBe(200);
  });

  test("nothing but passkeys is offered", async () => {
    const browser = new Browser();
    for (const path of ["/sign-up/email", "/sign-in/email", "/sign-in/social", "/update-user", "/token"]) {
      expect((await browser.call(path, {})).status).toBe(404);
    }
  });
});
