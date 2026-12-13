import { mcp } from "@better-auth/mcp";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { bearer, deviceAuthorization, jwt } from "better-auth/plugins";

import type { Db } from "./db/index.ts";
import * as schema from "./db/schema.ts";
import type { Kv } from "./kv.ts";

/** The core checks these on every token. Keep both sides the same. */
export const JWT_ISSUER = "tara";
export const JWT_AUDIENCE = "tara-core";

/** What another agent asks for to use a person's Tara apps. The core checks it on `/mcp`. */
export const MCP_SCOPE = "tara";

/** Programs allowed to start a device sign-in. */
export const DEVICE_CLIENTS = ["tara-cli", "tara-desktop", "tara-mobile", "taralab"];

export type AuthConfig = {
  secret: string;
  webOrigin: string;
  trustedOrigins: string[];
  google?: { clientId: string; clientSecret: string };
  /** The request header that carries the visitor's address. */
  ipHeader: string;
  /** Tests only. Production signs in with Google. */
  passwords?: boolean;
};

export function createAuth(db: Db, kv: Kv, config: AuthConfig) {
  return betterAuth({
    baseURL: config.webOrigin,
    secret: config.secret,
    trustedOrigins: config.trustedOrigins,
    database: drizzleAdapter(db, { provider: "pg", schema }),
    secondaryStorage: {
      get: (key) => kv.get(key),
      set: (key, value, ttl) => kv.set(key, value, ttl),
      delete: (key) => kv.delete(key),
      getAndDelete: (key) => kv.getAndDelete(key),
      increment: (key, ttl) => kv.increment(key, ttl),
    },
    // The database stays the record: losing Redis must not sign everyone out.
    session: { storeSessionInDatabase: true },
    verification: { storeInDatabase: true },
    rateLimit: { enabled: true, storage: "secondary-storage" },
    advanced: { database: { generateId: () => crypto.randomUUID() }, ipAddress: { ipAddressHeaders: [config.ipHeader] } },
    emailAndPassword: { enabled: Boolean(config.passwords) },
    socialProviders: config.google ? { google: config.google } : {},
    plugins: [
      bearer(),
      // Ten-minute tokens for the core. `sid` lets it refuse one whose session was ended.
      jwt({
        jwks: { keyPairConfig: { alg: "EdDSA", crv: "Ed25519" } },
        // The OAuth provider needs a URL as its issuer; the apps' own tokens keep `tara`, set in their payload.
        jwt: { issuer: `${config.webOrigin}/api/auth`, audience: JWT_AUDIENCE, expirationTime: "10m", definePayload: ({ session }) => ({ sid: session.id, iss: JWT_ISSUER }) },
      }),
      deviceAuthorization({ verificationUri: `${config.webOrigin}/device`, validateClient: (id) => DEVICE_CLIENTS.includes(id) }),
      // Sign-in for other agents (MCP): they register, the person allows them, and they get a token for `/mcp` only.
      mcp({
        loginPage: "/login",
        consentPage: "/consent",
        resource: `${config.webOrigin}/mcp`,
        scopes: ["openid", "profile", "offline_access", MCP_SCOPE],
        allowDynamicClientRegistration: true,
        allowUnauthenticatedClientRegistration: true,
        // Command-line agents listen on this computer and rarely say what kind of app they are.
        clientRegistrationDefaultApplicationType: "infer",
      }),
    ],
    telemetry: { enabled: false },
  });
}

export type Auth = ReturnType<typeof createAuth>;
