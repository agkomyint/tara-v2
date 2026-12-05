import { createTaraApps } from "@tara/sdk";

import { authorization } from "@/lib/core";

/** Reviews is a core app (`crates/reviews`): the screen runs its actions. */
const apps = createTaraApps({
  baseUrl: "",
  token: () => authorization().then(({ authorization }) => authorization.slice("Bearer ".length)),
});

export const KINDS = ["hotel", "food", "product", "place", "service", "app", "other"] as const;
export type Kind = (typeof KINDS)[number];
export type Price = { amount: number; currency: string };
export type Review = {
  id: string;
  kind: Kind;
  itemName: string;
  place: string | null;
  item: string;
  title: string;
  body: string;
  stars: number;
  pros: string[];
  cons: string[];
  price: Price | null;
  author: { name: string; image: string | null };
  status: "live" | "hidden" | "archived";
  mine: boolean;
  createdAt: string;
};
export type Item = { item: string; kind: Kind; name: string; place: string | null; average: number; count: number };

/** An empty `place` and a null `price` clear them. */
export type ReviewFields = {
  kind: Kind;
  itemName: string;
  place: string;
  title: string;
  body: string;
  stars: number;
  pros: string[];
  cons: string[];
  price: Price | null;
  anonymous: boolean;
};

async function run<T>(action: string, args: Record<string, unknown>, options?: { yes?: boolean; key?: string }) {
  return (await apps.run("reviews", action, args, options)).result as T;
}

/** Pressing a button is the person's yes. */
const yes = { yes: true };

export const reviewsClient = {
  search: async (query: string, kind: Kind | "") => (await run<{ reviews: Review[] }>("search", { query, ...(kind ? { kind } : {}) })).reviews,
  read: (item: string) => run<{ item: Item; reviews: Review[] }>("read", { item }),
  mine: async () => (await run<{ reviews: Review[] }>("mine", {})).reviews,
  /** `key` is kept until the post is known to have worked, so a second try posts nothing twice. */
  post: (fields: ReviewFields, key: string) => run<{ item: string }>("post", { ...fields }, { yes: true, key }),
  update: (reviewId: string, fields: Partial<ReviewFields> & { archived?: boolean }) => run<{ item: string; status: Review["status"] }>("update", { reviewId, ...fields }, yes),
  report: (reviewId: string) => run<unknown>("report", { reviewId }, yes),
};

/** Tara's tools after which an open list of reviews is out of date. */
export const changesReviews = (tool: string) => tool === "post_review" || tool === "update_review" || tool === "report_review";

/** One point per line. */
export const lines = (text: string) => text.split("\n").map((line) => line.trim()).filter(Boolean);

export const stars = (count: number) => "★".repeat(Math.round(count)) + "☆".repeat(5 - Math.round(count));
