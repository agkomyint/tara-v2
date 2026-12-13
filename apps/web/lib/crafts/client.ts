import { createTaraApps } from "@tara/sdk";

import { authorization } from "@/lib/core";

/** The ASEAN crafts archive is a core app (`crates/crafts`), read-only: the screen runs its actions. */
const apps = createTaraApps({
  baseUrl: "",
  token: () => authorization().then(({ authorization }) => authorization.slice("Bearer ".length)),
});

export type Country = { country: string; crafts: number };
export type CraftCard = { id: string; name: string; country: string; sensitive: boolean; pictures: number; sources: number; picture: string | null };
export type Picture = { title: string; author: string; license: string; license_url: string; page: string; picture: string; description: string };
export type Source = { url: string; title: string; score: number; snippet: string; tier: number };
export type Craft = { id: string; name: string; country: string; sensitive: boolean; note: string | null; pictures: Picture[]; sources: Source[] };

const run = async <T>(action: string, input: Record<string, unknown> = {}) => (await apps.run("crafts", action, input)).result as T;

export const craftsClient = {
  countries: () => run<{ countries: Country[] }>("countries"),
  search: (query: string, country: string | null) => run<{ total: number; crafts: CraftCard[] }>("search", { query, ...(country ? { country } : {}), limit: 80 }),
  read: (id: string) => run<Craft>("read", { id }),
};
