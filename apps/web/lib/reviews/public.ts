import "server-only";

import { connection } from "next/server";

/** What the core tells someone who is not signed in. It never carries a picture or the id of a person. */
export type PublicReview = {
  id: string;
  kind: string;
  itemName: string;
  place: string | null;
  item: string;
  title: string;
  body: string;
  stars: number;
  pros: string[];
  cons: string[];
  price: { amount: number; currency: string } | null;
  author: { name: string };
  createdAt: string;
  edited: boolean;
  context: { relationship?: string; duration?: string; firstHand?: boolean | null };
  recommendation: string | null;
  dimensions: { id: string; score: number; note: string }[];
  experienceDate: string | null;
};

export type PublicItem = { item: string; kind: string; name: string; place: string | null; average: number; count: number };

/** Asked per request, never while building (the core is not there then): `connection` makes the page dynamic. */
async function core(path: string) {
  await connection();
  const base = process.env.CORE_URL ?? "http://127.0.0.1:4870";
  return fetch(`${base}${path}`, { next: { revalidate: 60 } }).catch(() => null);
}

export async function latestReviews(): Promise<PublicReview[] | null> {
  const answer = await core("/v1/public/reviews");
  if (!answer?.ok) return null;
  return ((await answer.json()) as { reviews: PublicReview[] }).reviews;
}

/** null: there is no such live review. */
export async function oneReview(id: string): Promise<{ review: PublicReview; item: PublicItem; more: PublicReview[] } | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const answer = await core(`/v1/public/reviews/${id}`);
  if (!answer?.ok) return null;
  return (await answer.json()) as { review: PublicReview; item: PublicItem; more: PublicReview[] };
}

export const RECOMMENDATION: Record<string, string> = {
  recommend: "Recommends it",
  neutral: "Neutral",
  not_recommend: "Does not recommend it",
};
