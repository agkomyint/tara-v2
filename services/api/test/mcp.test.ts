import { describe, expect, test } from "bun:test";
import { createHash, randomBytes } from "node:crypto";

import { testServer, WEB } from "./harness.ts";

const REDIRECT = "http://127.0.0.1:33418/callback";
const part = (token: string, index: number) => JSON.parse(Buffer.from(token.split(".")[index]!, "base64url").toString()) as Record<string, unknown>;

describe("sign-in for other agents", () => {
  test("register, allow, get a token for /mcp, then remove the app", async () => {
    const { app } = await testServer();
    let cookie = "";
    const call = (path: string, init: { method?: string; body?: unknown; form?: Record<string, string> } = {}) =>
      app(
        new Request(`${WEB}${path}`, {
          method: init.method ?? (init.body || init.form ? "POST" : "GET"),
          headers: {
            origin: WEB,
            accept: "application/json",
            ...(cookie ? { cookie } : {}),
            ...(init.body ? { "content-type": "application/json" } : {}),
            ...(init.form ? { "content-type": "application/x-www-form-urlencoded" } : {}),
          },
          body: init.form ? new URLSearchParams(init.form) : init.body ? JSON.stringify(init.body) : undefined,
        }),
      );

    const metadata = (await (await call("/.well-known/oauth-authorization-server/api/auth")).json()) as Record<string, string>;
    expect(metadata.issuer).toBe(`${WEB}/api/auth`);
    expect(metadata.registration_endpoint).toBe(`${WEB}/api/auth/oauth2/register`);

    // An agent registers itself before anyone has signed in.
    const registered = await call("/api/auth/oauth2/register", {
      body: { client_name: "Claude Code", redirect_uris: [REDIRECT], token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"], response_types: ["code"] },
    });
    expect(registered.status).toBeLessThan(300);
    const { client_id } = (await registered.json()) as { client_id: string };

    const signedUp = await call("/api/auth/sign-up/email", { body: { email: "agent@example.test", password: "password-123456", name: "Agent Owner" } });
    expect(signedUp.status).toBe(200);
    cookie = signedUp.headers.getSetCookie().map((value) => value.split(";")[0]).join("; ");

    // The apps' own tokens keep their issuer, which the core checks.
    const own = (await (await call("/api/auth/token")).json()) as { token: string };
    expect(part(own.token, 1)).toMatchObject({ iss: "tara", aud: "tara-core" });

    const verifier = randomBytes(32).toString("base64url");
    const query = new URLSearchParams({
      response_type: "code",
      client_id,
      redirect_uri: REDIRECT,
      scope: "openid offline_access tara",
      state: "s1",
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      code_challenge_method: "S256",
      resource: `${WEB}/mcp`,
    });
    const to = async (response: Response) => {
      const header = response.headers.get("location");
      if (header) return new URL(header, WEB);
      const body = (await response.json()) as { url?: string; redirect_uri?: string };
      return new URL(body.url ?? body.redirect_uri ?? "", WEB);
    };
    const consent = await to(await call(`/api/auth/oauth2/authorize?${query}`));
    expect(consent.pathname).toBe("/consent");
    expect(consent.searchParams.get("sig")).toBeTruthy();

    const allowed = await to(await call("/api/auth/oauth2/consent", { body: { accept: true, oauth_query: consent.search.slice(1) } }));
    expect(allowed.searchParams.get("state")).toBe("s1");

    const granted = await call("/api/auth/oauth2/token", {
      form: { grant_type: "authorization_code", client_id, code: allowed.searchParams.get("code")!, redirect_uri: REDIRECT, code_verifier: verifier, resource: `${WEB}/mcp` },
    });
    expect(granted.status).toBe(200);
    const tokens = (await granted.json()) as { access_token: string; refresh_token: string };

    // Exactly what the core looks for.
    expect(part(tokens.access_token, 0).typ).toBe("at+jwt");
    const claims = part(tokens.access_token, 1);
    expect(claims.iss).toBe(`${WEB}/api/auth`);
    expect([claims.aud].flat()).toContain(`${WEB}/mcp`);
    expect(claims.azp).toBe(client_id);
    expect(String(claims.scope).split(" ")).toContain("tara");
    expect(claims.sub).toBeTruthy();

    const listed = (await (await call("/v1/connections")).json()) as { connections: { client_id: string; name: string }[] };
    expect(listed.connections).toMatchObject([{ client_id, name: "Claude Code" }]);

    expect((await call("/v1/connections/remove", { body: { client_id } })).status).toBe(200);
    expect((await (await call("/v1/connections")).json()) as unknown).toEqual({ connections: [] });
    const refreshed = await call("/api/auth/oauth2/token", { form: { grant_type: "refresh_token", client_id, refresh_token: tokens.refresh_token, resource: `${WEB}/mcp` } });
    expect(refreshed.status).toBeGreaterThanOrEqual(400);
  });
});
