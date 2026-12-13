import "server-only";
import { cache } from "react";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { db } from "@/db";
import { user } from "@/db/schema";

// ARGUS lives inside Taraspace, at the same address, so a visitor's Tara sign-in cookie reaches it. Tara's
// sign-in service (services/api) says who that is; ARGUS keeps no passwords or sessions of its own.
const API = process.env.TARA_API_URL ?? "http://127.0.0.1:4871";

export type TaraMember = { id: string; name: string; email: string; image: string | null };

async function ask<T>(path: string): Promise<T | null> {
  const cookie = (await headers()).get("cookie");
  if (!cookie) return null;
  const res = await fetch(`${API}${path}`, { headers: { cookie }, cache: "no-store" }).catch(() => null);
  if (!res?.ok) return null;
  return (await res.json().catch(() => null)) as T | null;
}

/** The signed-in Tara member, or null. Their row in `argus.user` is kept in step on each visit. Cached per request. */
export const taraMember = cache(async (): Promise<TaraMember | null> => {
  const found = await ask<{ user?: { id: string; name: string; email: string; image?: string | null } }>("/api/auth/get-session");
  const u = found?.user;
  if (!u?.id) return null;
  const member = { id: u.id, name: u.name || "Member", email: u.email, image: u.image ?? null };
  await db
    .insert(user)
    .values(member)
    .onConflictDoUpdate({ target: user.id, set: { name: member.name, email: member.email, image: member.image, updatedAt: new Date() } });
  return member;
});

/**
 * The member's ten-minute Tara token. Model calls go to Tara Gateway with it, so Tara bills that member's credit.
 * Cached per request.
 */
export const taraToken = cache(async (): Promise<string | null> => (await ask<{ token: string }>("/api/auth/token"))?.token ?? null);

/**
 * Sends a signed-out visitor to Taraspace's own sign-in (through `/signin`, which leaves Orbit's frame), and back to
 * `back` (an ARGUS path, without `/argus`) after.
 */
export function toSignIn(back = "/projects"): never {
  redirect(`/signin?back=${encodeURIComponent(back)}`);
}
