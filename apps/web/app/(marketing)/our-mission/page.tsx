import type { Metadata } from "next";
import Link from "next/link";

import { MarketingPageShell } from "@/components/marketing/marketing-page-shell";
import { Button } from "@/components/ui/button";
import { createPageMetadata } from "@/lib/seo";

export const metadata: Metadata = createPageMetadata({
  title: "Our mission",
  description:
    "Research belongs to everyone. TaraSpace keeps open data, tools and models in one ecosystem.",
  path: "/our-mission",
});

export default function OurMissionPage() {
  return (
    <MarketingPageShell>
      <article className="max-w-3xl">
        <p className="text-xs font-medium uppercase tracking-[0.16em] text-muted-foreground">
          Our mission
        </p>
        <h1 className="mt-4 text-4xl font-semibold leading-tight tracking-tight sm:text-5xl">
          Research belongs to everyone.
        </h1>

        <div className="mt-8 space-y-8 text-base leading-7 text-muted-foreground">
          <section>
            <p>
              TaraSpace is research infrastructure: open data, tools and models
              in one ecosystem. One question can carry you from curiosity to
              result, and what you make stays yours to keep and share.
            </p>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-foreground">One workspace, many apps</h2>
            <p className="mt-3">
              You talk to Tara in a chat, and Tara works with the apps beside
              it: notes, a calendar, messages, Spaces for sharing files, reviews
              anyone can read, servers and more. Learn how it fits together in{" "}
              <Link href="/docs" className="text-foreground underline underline-offset-4 hover:no-underline">
                the documentation
              </Link>
              .
            </p>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-foreground">Open by default</h2>
            <p className="mt-3">
              Reviews, projects and shared Spaces are readable by everyone.
              Providers are swappable: Tara works with the models, search and
              compute you choose, and everything is reachable through an open
              API and SDK.
            </p>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-foreground">Built in the open</h2>
            <p className="mt-3">
              TaraSpace is built by a solo founder, in public, one reviewable
              change at a time. If the mission speaks to you, the fastest way
              to understand it is to use it.
            </p>
            <div className="mt-6 flex flex-wrap gap-3">
              <Button nativeButton={false} render={<Link href="/chat" />} variant="accent">
                Open workspace
              </Button>
              <Button nativeButton={false} render={<Link href="/docs" />} variant="outline">
                Read documentation
              </Button>
            </div>
          </section>
        </div>
      </article>
    </MarketingPageShell>
  );
}
