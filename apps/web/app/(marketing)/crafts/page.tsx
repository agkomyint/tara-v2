import type { Metadata } from "next";
import Link from "next/link";

import { MarketingPageShell } from "@/components/marketing/marketing-page-shell";
import { buttonVariants } from "@tara/ui/ui/button";
import { publicCrafts } from "@/lib/crafts/public";

export const metadata: Metadata = {
  title: "Crafts of Southeast Asia",
  description: "Traditional crafts of the ASEAN countries, with credited Wikimedia Commons pictures and sources.",
};

type Props = { searchParams: Promise<{ q?: string | string[]; country?: string | string[] }> };

const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) ?? "";

export default async function Page({ searchParams }: Props) {
  const params = await searchParams;
  const q = one(params.q).trim();
  const country = one(params.country).trim() || null;
  const found = await publicCrafts(q, country);
  const link = (next: string | null) => {
    const p = new URLSearchParams();
    if (q) p.set("q", q);
    if (next) p.set("country", next);
    return p.size ? `/crafts?${p}` : "/crafts";
  };
  return (
    <MarketingPageShell>
      <div className="mx-auto max-w-5xl">
        <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">Crafts of Southeast Asia</h1>
        <p className="mt-3 max-w-2xl text-muted-foreground">
          Traditional crafts of the ASEAN countries. Each picture is from Wikimedia Commons and names its author and licence; each craft lists where to read more.
        </p>
        <form action="/crafts" className="mt-6 flex max-w-xl gap-2">
          {country ? <input type="hidden" name="country" value={country} /> : null}
          <input
            name="q"
            defaultValue={q}
            placeholder="Find a craft: weaving, silver, batik…"
            aria-label="Find a craft"
            className="min-h-10 flex-1 rounded-lg border border-input bg-background px-3 text-sm"
          />
          <button type="submit" className={`${buttonVariants({ variant: "accent" })} min-h-10`}>Find</button>
        </form>
        {found === null ? (
          <p className="mt-8 text-muted-foreground">The archive cannot be loaded right now. Try again in a moment.</p>
        ) : (
          <>
            <nav aria-label="Countries" className="mt-5 flex flex-wrap gap-2">
              <Link href={link(null)} aria-current={country ? undefined : "page"} className={`flex min-h-10 items-center rounded-full border px-3 text-sm ${country ? "border-border text-muted-foreground hover:text-foreground" : "border-foreground"}`}>
                All
              </Link>
              {found.countries.map((c) => (
                <Link key={c.country} href={link(c.country)} aria-current={country === c.country ? "page" : undefined} className={`flex min-h-10 items-center rounded-full border px-3 text-sm ${country === c.country ? "border-foreground" : "border-border text-muted-foreground hover:text-foreground"}`}>
                  {c.country} <span className="ml-1 text-xs text-muted-foreground">{c.crafts}</span>
                </Link>
              ))}
            </nav>
            <p className="mt-6 text-sm text-muted-foreground">{found.total === 1 ? "1 craft" : `${found.total} crafts`}</p>
            {found.crafts.length === 0 ? (
              <p className="mt-4 text-muted-foreground">No craft matches that.</p>
            ) : (
              <ul className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
                {found.crafts.map((craft) => (
                  <li key={craft.id}>
                    <Link href={`/crafts/${craft.id}`} className="block overflow-hidden rounded-xl border border-border bg-card transition-colors hover:bg-muted">
                      <span className="block aspect-[4/3] bg-muted">
                        {/* eslint-disable-next-line @next/next/no-img-element -- a Wikimedia Commons file, credited on the craft's page */}
                        {craft.picture ? <img src={craft.picture} alt="" loading="lazy" referrerPolicy="no-referrer" className="size-full object-cover" /> : null}
                      </span>
                      <span className="block p-3">
                        <span className="block text-sm font-medium">{craft.name}</span>
                        <span className="block text-xs text-muted-foreground">{craft.country}</span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
        <div className="mt-10 rounded-xl border border-border bg-muted/40 p-6 text-center">
          <h2 className="text-lg font-medium">Ask Tara about a craft</h2>
          <p className="mx-auto mt-2 max-w-md text-sm text-muted-foreground">Sign in to open the archive in Orbit beside a chat, and ask Tara where a craft comes from or how it is made.</p>
          <Link href="/login?next=/chat" className={`${buttonVariants({ variant: "accent" })} mt-4 min-h-10`}>
            Sign in
          </Link>
        </div>
      </div>
    </MarketingPageShell>
  );
}
