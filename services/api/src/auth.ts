import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { bearer, deviceAuthorization, jwt } from "better-auth/plugins";

import type { Db } from "./db/index.ts";
import * as schema from "./db/schema.ts";
import type { Kv } from "./kv.ts";

/** The core checks these on every token. Keep both sides the same. */
export const JWT_ISSUER = "tara";
export const JWT_AUDIENCE = "tara-core";

/** Programs allowed to start a device sign-in. */
export const DEVICE_CLIENTS = ["tara-cli", "tara-desktop", "tara-mobile"];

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
        jwt: { issuer: JWT_ISSUER, audience: JWT_AUDIENCE, expirationTime: "10m", definePayload: ({ session }) => ({ sid: session.id }) },
      }),
      deviceAuthorization({ verificationUri: `${config.webOrigin}/device`, validateClient: (id) => DEVICE_CLIENTS.includes(id) }),
    ],
    telemetry: { enabled: false },
  });
}

export type Auth = ReturnType<typeof createAuth>;
