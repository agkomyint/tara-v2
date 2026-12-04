import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import * as schema from "./schema.ts";

/** Postgres in production, PGlite in tests. */
export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;

export function connect(url: string) {
  const clean = new URL(url);
  // postgres.js would send this libpq-only option to the server, which rejects it.
  clean.searchParams.delete("channel_binding");
  // prepare: false because pooled connections (Neon, PgBouncer) do not keep prepared statements.
  const client = postgres(clean.toString(), { prepare: false, max: 10, connect_timeout: 20, onnotice: () => {} });
  return { db: drizzle(client, { schema }), close: () => client.end({ timeout: 5 }) };
}
