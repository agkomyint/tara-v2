import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { CraftPage } from "@/components/crafts/craft-page";
import { MarketingPageShell } from "@/components/marketing/marketing-page-shell";
import { publicCraft } from "@/lib/crafts/public";

type Props = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const craft = await publicCraft((await params).id);
  if (!craft) return { title: "Craft not found", robots: { index: false } };
  const title = `${craft.name} · ${craft.country}`;
  const description = (craft.pictures[0]?.description || `${craft.name}, a traditional craft of ${craft.country}, with credited pictures and sources.`).slice(0, 200);
  return { title, description, openGraph: { title, description, type: "article" } };
}

export default async function Page({ params }: Props) {
  const craft = await publicCraft((await params).id);
  if (!craft) notFound();
  return (
    <MarketingPageShell>
      <div className="@container mx-auto max-w-3xl">
        <Link href="/crafts" className="text-sm text-muted-foreground hover:text-foreground">
          ← All crafts
        </Link>
        <div className="mt-6">
          <CraftPage craft={craft} heading={<h1 className="text-3xl font-semibold leading-tight tracking-tight sm:text-4xl">{craft.name}</h1>} />
        </div>
      </div>
    </MarketingPageShell>
  );
}
