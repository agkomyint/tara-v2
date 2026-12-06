/** The other agents a person has allowed to use their Tara apps. */
import { and, desc, eq } from "drizzle-orm";

import type { Db } from "./db/index.ts";
import { oauthAccessToken, oauthClient, oauthConsent, oauthRefreshToken } from "./db/schema.ts";

export async function list(db: Db, userId: string) {
  const rows = await db
    .select({ client_id: oauthConsent.clientId, name: oauthClient.name, created_at: oauthConsent.createdAt })
    .from(oauthConsent)
    .innerJoin(oauthClient, eq(oauthClient.clientId, oauthConsent.clientId))
    .where(eq(oauthConsent.userId, userId))
    .orderBy(desc(oauthConsent.createdAt));
  return rows.map((row) => ({ ...row, name: row.name ?? "Unnamed app", created_at: row.created_at.toISOString() }));
}

/** The core looks for the consent on every call, so access ends at once; the tokens go so it cannot come back. */
export async function remove(db: Db, userId: string, clientId: string) {
  await db.transaction(async (tx) => {
    await tx.delete(oauthAccessToken).where(and(eq(oauthAccessToken.userId, userId), eq(oauthAccessToken.clientId, clientId)));
    await tx.delete(oauthRefreshToken).where(and(eq(oauthRefreshToken.userId, userId), eq(oauthRefreshToken.clientId, clientId)));
    await tx.delete(oauthConsent).where(and(eq(oauthConsent.userId, userId), eq(oauthConsent.clientId, clientId)));
  });
}
