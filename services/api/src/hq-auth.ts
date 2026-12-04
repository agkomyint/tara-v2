// Sign-in for HQ: passkeys only, apart from the main site's sign-in.
//
// HQ sessions live in `hq_session`, which the main sign-in never reads, and they are not cached in Redis, so
// the table is the only place one exists. Who is staff is the core's to say (`core.staff`); this only reads it.
import { createHash, createHmac, randomUUID } from "node:crypto";

import { passkey } from "@better-auth/passkey";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError, createAuthMiddleware, getSessionFromCtx } from "better-auth/api";
import { sql, type SQL } from "drizzle-orm";

import type { Db } from "./db/index.ts";
import * as schema from "./db/schema.ts";
import type { Kv } from "./kv.ts";

const BASE_PATH = "/api/hq-auth";
const SESSION_SECONDS = 8 * 60 * 60;
/** Adding or removing a passkey needs a sign-in this recent. The core uses the same limit for changes. */
const FRESH_MS = 15 * 60 * 1000;
const REGISTER = ["/passkey/generate-register-options", "/passkey/verify-registration"];
/** Everything else Better Auth can do is not offered here. */
const ALLOWED = new Set([
  ...REGISTER,
  "/passkey/generate-authenticate-options",
  "/passkey/verify-authentication",
  "/passkey/list-user-passkeys",
  "/passkey/delete-passkey",
  "/get-session",
  "/sign-out",
]);

export type HqAuthConfig = { secret: string; origin: string; ipHeader: string };

const refuse = (message: string) => new APIError("FORBIDDEN", { message });

export function createHqAuth(db: Db, kv: Kv, config: HqAuthConfig) {
  /** postgres.js answers with the rows, PGlite with `{ rows }`. */
  async function rows<T>(query: SQL): Promise<T[]> {
    const result = (await db.execute(query)) as unknown as T[] | { rows: T[] };
    return Array.isArray(result) ? result : result.rows;
  }

  async function isStaff(userId: string) {
    const found = await rows(sql`
      SELECT 1 FROM core.staff t JOIN public."user" u ON t.email = lower(u.email)
      WHERE u.id = ${userId} AND t.active AND (t.user_id IS NULL OR t.user_id = u.id)`);
    return found.length > 0;
  }

  const hash = (token: string) => createHash("sha256").update(token).digest("hex");

  /** The email a passkey link is for, if the link is still good. The core makes links; each works once. */
  async function invited(token: string | null | undefined) {
    if (!token || token.length > 200) throw refuse("Open your HQ invite link.");
    const [found] = await rows<{ email: string }>(sql`
      SELECT i.email FROM core.hq_invite i JOIN core.staff t ON t.email = i.email
      WHERE i.token_hash = ${hash(token)} AND i.expires_at > now() AND t.active
        AND NOT EXISTS (SELECT 1 FROM public.hq_invite_used used WHERE used.token_hash = i.token_hash)`);
    if (!found) throw refuse("This invite link is used or expired. Ask for a new one.");
    return found.email;
  }

  async function userFor(email: string) {
    const find = () => rows<{ id: string }>(sql`SELECT id FROM public."user" WHERE lower(email) = ${email}`);
    let [user] = await find();
    if (!user) {
      await db.insert(schema.user).values({ id: randomUUID(), name: email.split("@")[0]!, email, emailVerified: true }).onConflictDoNothing();
      [user] = await find();
    }
    return user!;
  }

  const auth = betterAuth({
    baseURL: config.origin,
    basePath: BASE_PATH,
    // Its own secret, so a cookie signed for the main site is never valid here.
    secret: createHmac("sha256", config.secret).update("tara-hq").digest("hex"),
    trustedOrigins: [config.origin],
    database: drizzleAdapter(db, { provider: "pg", schema: { ...schema, session: schema.hqSession } }),
    session: { expiresIn: SESSION_SECONDS, disableSessionRefresh: true },
    verification: { storeInDatabase: true },
    rateLimit: {
      enabled: true,
      customStorage: {
        async consume(key: string, rule: { window: number; max: number }) {
          const allowed = (await kv.increment(`hq-rate:${key}`, rule.window)) <= rule.max;
          return { allowed, retryAfter: allowed ? null : rule.window };
        },
      },
    },
    advanced: {
      cookiePrefix: "tara-hq",
      database: { generateId: () => crypto.randomUUID() },
      ipAddress: { ipAddressHeaders: [config.ipHeader] },
      defaultCookieAttributes: { sameSite: "strict" },
    },
    databaseHooks: {
      session: {
        create: {
          // Whatever the way in, only current staff get a session.
          before: async (session) => {
            if (!(await isStaff(session.userId))) throw refuse("You do not have access to HQ.");
          },
        },
      },
    },
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        const registering = REGISTER.includes(ctx.path);
        if (!registering && ctx.path !== "/passkey/delete-passkey") return;
        const session = await getSessionFromCtx(ctx);
        if (!session) return; // registering by invite link; deleting is refused by the plugin
        if (registering && ctx.query?.context) throw refuse("Sign out before using an invite link.");
        if (Date.now() - new Date(session.session.createdAt).getTime() > FRESH_MS) throw refuse("Confirm your passkey first.");
        if (!(await isStaff(session.user.id))) throw refuse("You do not have access to HQ.");
        if (ctx.path === "/passkey/delete-passkey") {
          const [left] = await rows<{ count: number }>(sql`SELECT count(*)::int AS count FROM public.passkey WHERE user_id = ${session.user.id}`);
          if ((left?.count ?? 0) <= 1) throw refuse("Add another passkey before removing your only one.");
        }
      }),
    },
    plugins: [
      passkey({
        rpID: new URL(config.origin).hostname,
        rpName: "Tara HQ",
        origin: config.origin,
        authenticatorSelection: { residentKey: "required", userVerification: "required" },
        registration: {
          requireSession: false,
          async resolveUser({ context }) {
            const email = await invited(context);
            const user = await userFor(email);
            return { id: user.id, name: email };
          },
          async afterVerification({ user, context }) {
            if (!context) return; // a signed-in person adding another passkey
            await invited(context);
            const [claimed] = await db.insert(schema.hqInviteUsed).values({ tokenHash: hash(context) }).onConflictDoNothing().returning();
            if (!claimed) throw refuse("This invite link is used or expired. Ask for a new one.");
            // A link starts this person's HQ sign-in over, so a lost device stops working.
            await db.execute(sql`DELETE FROM public.passkey WHERE user_id = ${user.id}`);
            await db.execute(sql`DELETE FROM public.hq_session WHERE user_id = ${user.id}`);
          },
        },
      }),
    ],
    telemetry: { enabled: false },
  });

  /** Session tokens stay in the HttpOnly cookie; they are taken out of what page scripts can read. */
  async function hideToken(response: Response) {
    if (!response.headers.get("content-type")?.includes("application/json")) return response;
    const body = (await response.clone().json().catch(() => null)) as { session?: { token?: string } } | null;
    if (!body?.session?.token) return response;
    delete body.session.token;
    const headers = new Headers(response.headers);
    headers.delete("content-length");
    return new Response(JSON.stringify(body), { status: response.status, headers });
  }

  return async function handle(request: Request): Promise<Response> {
    const path = new URL(request.url).pathname.slice(BASE_PATH.length);
    if (!ALLOWED.has(path)) return Response.json({ message: "Not found." }, { status: 404 });
    return hideToken(await auth.handler(request));
  };
}

export type HqAuth = ReturnType<typeof createHqAuth>;
