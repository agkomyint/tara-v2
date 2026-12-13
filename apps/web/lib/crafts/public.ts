import "server-only";

import { connection } from "next/server";

import type { Country, Craft, CraftCard } from "@/lib/crafts/client";

/** Asked per request, never while building (the core is not there then): `connection` makes the page dynamic. */
async function core(path: string) {
  await connection();
  const base = process.env.CORE_URL ?? "http://127.0.0.1:4870";
  return fetch(`${base}${path}`, { next: { revalidate: 3600 } }).catch(() => null);
}

/** Every craft that matches; null when the core cannot be reached. */
export async function publicCrafts(q: string, country: string | null): Promise<{ total: number; crafts: CraftCard[]; countries: Country[] } | null> {
  const params = new URLSearchParams();
  if (q) params.set("q", q.slice(0, 200));
  if (country) params.set("country", country.slice(0, 80));
  const answer = await core(`/v1/public/crafts${params.size ? `?${params}` : ""}`);
  if (!answer?.ok) return null;
  return (await answer.json()) as { total: number; crafts: CraftCard[]; countries: Country[] };
}

/** null: there is no such craft. */
export async function publicCraft(id: string): Promise<Craft | null> {
  if (!/^[a-z]{2}-[a-z0-9-]{1,80}$/.test(id)) return null;
  const answer = await core(`/v1/public/crafts/${id}`);
  if (!answer?.ok) return null;
  return (await answer.json()) as Craft;
}
