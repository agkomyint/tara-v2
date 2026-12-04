import type { ComponentProps, ReactNode } from "react";
import Link from "next/link";
import { Newsreader } from "next/font/google";

import { CalendarClock, Mail, MessageCircle, Users, UserSearch, Video, type LucideIcon } from "lucide-react";

import { ToolsWorkbench } from "@/components/marketing/landing/tools-workbench";
import { FeatureVisual } from "@/components/marketing/landing/feature-visual";
import { FounderPhoto } from "@/components/marketing/landing/founder-photo";
import { LandingInteractions } from "@/components/marketing/landing/landing-interactions";
import { LandingPrompt } from "@/components/marketing/landing/landing-prompt";
import { explore, founder, partners, platformUrl, stack } from "@/components/marketing/landing/platform-data";
import { SocialLinks } from "@/components/marketing/landing/social-links";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const newsreader = Newsreader({ subsets: ["latin"], style: ["normal", "italic"], variable: "--font-landing-serif" });
const serif = "font-[family-name:var(--font-landing-serif)]";
const shell = "mx-auto max-w-6xl px-5 sm:px-8";
const heading = cn(serif, "text-balance text-4xl leading-[1.05] tracking-[-0.025em] sm:text-5xl");

const navLink = "flex h-14 items-center whitespace-nowrap hover:text-foreground";
const textLink = "inline-flex min-h-11 items-center gap-1 rounded-sm text-sm text-foreground underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";
const isExternal = (href: string) => href.startsWith("http");
const externalProps = (href: string) => (isExternal(href) ? { target: "_blank", rel: "noreferrer" } : {});

const exploreIcons: Record<(typeof explore)[number]["icon"], LucideIcon> = { people: UserSearch, messages: MessageCircle, social: Users, booking: CalendarClock, meet: Video, mail: Mail };

type FeatureColumnProps = {
  kind: ComponentProps<typeof FeatureVisual>["kind"];
  title: string;
  href: string;
  linkLabel: string;
  headingId?: string;
  children: ReactNode;
};

/** Stacked on mobile and lg+; between sm and lg the visual sits beside the copy, which gets the wider track. */
function FeatureColumn({ kind, title, href, linkLabel, headingId, children }: FeatureColumnProps) {
  return (
    <div className="flex flex-col sm:grid sm:grid-cols-[minmax(16rem,2fr)_minmax(0,3fr)] sm:items-center sm:gap-8 lg:flex lg:items-stretch lg:gap-0">
      <FeatureVisual kind={kind} />
      <div className="min-w-0">
        <h2 id={headingId} className={cn(serif, "text-balance text-3xl sm:text-4xl")}>{title}</h2>
        {children}
        <Link href={href} className={cn(textLink, "mt-2")}>{linkLabel}<span aria-hidden="true">&rarr;</span></Link>
      </div>
    </div>
  );
}

export function PlatformLanding() {
  return (
    <main id="landing" className={cn(newsreader.variable, "min-h-dvh bg-background text-foreground")}>
      <LandingInteractions rootId="landing" />
      <header className="sticky top-0 z-30 border-b border-border bg-background/90 backdrop-blur">
        <div className={cn(shell, "flex flex-wrap items-center justify-between gap-x-6")}>
          <Link href="/" className="flex h-14 items-center gap-2 rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring" aria-label="TaraSpace home">
            <span aria-hidden="true" className="size-6 bg-foreground [mask:url(/brand/tara-mark.svg)_center/contain_no-repeat]" />
            <span className="text-sm font-medium">TaraSpace</span>
          </Link>
          <nav aria-label="Primary" className="hidden items-center gap-6 text-sm text-muted-foreground md:flex">
            <Link className={navLink} href="/spaces">Spaces</Link>
            <Link className={navLink} href="/reviews">Reviews</Link>
            <a className={navLink} href="#projects">Ecosystem</a>
            <a className={navLink} href={platformUrl} target="_blank" rel="noreferrer">Platform</a>
          </nav>
          <div className="flex h-14 items-center">
            <Button nativeButton={false} render={<Link href="/chat" />} size="sm" variant="accent">Open workspace</Button>
          </div>
        </div>
      </header>

      <section id="workspace" className={cn(shell, "scroll-mt-28 py-12 sm:py-16")}>
        <div className="landing-hero grid gap-10 lg:grid-cols-12 lg:items-center lg:gap-10">
          <div className="lg:col-span-6">
            <h1 className={cn(serif, "landing-rise mt-6 max-w-3xl text-balance text-4xl leading-[1.05] tracking-[-0.035em] sm:text-5xl lg:text-6xl")}>
              A place to follow <em className="text-accent">your questions.</em>
            </h1>
            <p className="landing-rise mt-7 max-w-xl text-pretty text-lg leading-8 text-muted-foreground">
              TaraSpace is research infrastructure: open data, tools and models in one ecosystem.
            </p>
          </div>
          <div className="landing-rise landing-rise-2 w-full lg:col-span-6">
            <LandingPrompt />
          </div>
        </div>
      </section>

      <section id="partners" aria-labelledby="partners-heading" className="border-y border-border">
        <div className={cn(shell, "flex flex-col gap-3 py-5 sm:flex-row sm:items-center sm:gap-8")}>
          <h2 id="partners-heading" className="text-xs text-muted-foreground">Partners</h2>
          <ul className="flex flex-wrap gap-x-8 gap-y-2">
            {partners.map((partner) => (
              <li key={partner.key} className="text-sm">
                <a href={partner.href} {...externalProps(partner.href)} className="rounded-sm underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">{partner.program}</a>
                <span className="text-muted-foreground"> · Member since <time dateTime={partner.joined}>{partner.joinedLabel}</time></span>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section id="spaces" aria-labelledby="spaces-heading" className="scroll-mt-20">
        <div className={cn(shell, "py-16 sm:py-20")}>
          <div className="grid gap-12 lg:grid-cols-3">
            <FeatureColumn kind="spaces" title="Interact with Spaces." href="/spaces" linkLabel="Explore Spaces" headingId="spaces-heading">
              <p className="mt-3 max-w-md text-sm leading-7 text-muted-foreground">Scan a Space to ask questions about a place, a business, or something you encounter. Explore what people share, wherever you find it.</p>
            </FeatureColumn>
            <FeatureColumn kind="review" title="Review anything." href="/reviews" linkLabel="Read reviews">
              <p className="mt-3 max-w-md text-sm leading-7 text-muted-foreground">Tell Tara how a hotel, a meal or a product was, in your own words and with a photo. It becomes a review anyone can find.</p>
            </FeatureColumn>
            <FeatureColumn kind="shop" title="Discover digital products." href="/bag/store" linkLabel="Browse Shop">
              <p className="mt-3 max-w-md text-sm leading-7 text-muted-foreground">Explore stores, discover what people create, and find digital products you can purchase through TaraSpace.</p>
            </FeatureColumn>
          </div>
        </div>
      </section>

      <section id="explore" aria-labelledby="explore-heading" className="scroll-mt-20 border-t border-border">
        <div className={cn(shell, "py-16 sm:py-20")}>
          <h2 id="explore-heading" className={cn(heading, "max-w-2xl")}>And make the rest of your day <em>easier.</em></h2>
          <p className="mt-4 max-w-xl text-pretty leading-7 text-muted-foreground">Everything below is free to try once you sign in.</p>
          <ul className="mt-10 grid gap-x-10 gap-y-8 sm:grid-cols-2 lg:grid-cols-3">
            {explore.map((item) => {
              const Icon = exploreIcons[item.icon];
              return (
                <li key={item.key} className="flex flex-col">
                  <Icon aria-hidden="true" className="size-6 text-accent" strokeWidth={1.4} />
                  <h3 className={cn(serif, "mt-3 text-2xl")}>{item.title}</h3>
                  <p className="mt-2 max-w-sm text-sm leading-7 text-muted-foreground">{item.body}</p>
                  <Link href={item.href} className={cn(textLink, "mt-1 self-start")}>{item.linkLabel}<span aria-hidden="true">&rarr;</span></Link>
                </li>
              );
            })}
          </ul>
        </div>
      </section>

      <section aria-labelledby="ecosystem-heading" className="border-y border-border bg-card">
        <div className={cn(shell, "flex flex-col items-center gap-10 py-16 sm:gap-12 sm:py-20")}>
          <div id="projects" className="max-w-3xl scroll-mt-20 text-center">
            <h2 id="ecosystem-heading" className={heading}>Different tools.<br className="sm:hidden" /> <em>Connected by curiosity.</em></h2>
            <p className="mx-auto mt-5 max-w-2xl text-pretty leading-7 text-muted-foreground">Tools maintained by TaraSpace, built for an open ecosystem.</p>
          </div>
          <div className="w-full">
            <ToolsWorkbench />
          </div>
          <dl className="w-full max-w-3xl divide-y divide-border border-y border-border text-sm">
            {stack.map((row) => (
              <div key={row.layer} className="grid grid-cols-[5rem_1fr] items-baseline gap-x-4 gap-y-1 py-3 sm:grid-cols-[6rem_12rem_1fr]">
                <dt className={cn(serif, "text-lg")}>{row.layer}</dt>
                <dd className="text-muted-foreground max-sm:col-start-2">{row.job}</dd>
                <dd className="col-start-2 flex flex-wrap gap-x-4 gap-y-1 sm:col-start-3">
                  {row.items.map((item) => item.href
                    ? <a key={item.name} href={item.href} {...externalProps(item.href)} className="rounded-sm underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">{item.name}</a>
                    : <span key={item.name} className="text-muted-foreground">{item.name}</span>)}
                </dd>
              </div>
            ))}
          </dl>
        </div>
      </section>

      <section id="about" aria-labelledby="about-heading" className={cn(shell, "scroll-mt-28 py-14 sm:py-20")}>
        <div className="mx-auto grid max-w-md grid-cols-[72px_1fr] items-center gap-5 sm:grid-cols-[88px_1fr] sm:gap-6">
          <FounderPhoto name={founder.name} />
          <div className="min-w-0">
            <p className="text-xs text-accent">Core maintainer &amp; founder</p>
            <h2 id="about-heading" className={cn(serif, "mt-2 break-words text-2xl tracking-[-0.025em] sm:text-3xl")}>{founder.name}</h2>
            <SocialLinks className="mt-4 flex-wrap" size="size-11" />
          </div>
        </div>
      </section>

      <footer className="border-t border-border"><div className={cn(shell, "flex flex-col gap-6 py-10 text-sm text-muted-foreground md:flex-row md:items-center md:justify-between")}><span>&copy; {new Date().getFullYear()} TaraSpace.</span><nav aria-label="Footer" className="flex flex-wrap gap-x-6 gap-y-2"><a href={platformUrl} className="inline-flex min-h-11 items-center hover:text-foreground">Developer Platform</a><Link href="/privacy" className="inline-flex min-h-11 items-center hover:text-foreground">Privacy</Link><Link href="/usage-policy" className="inline-flex min-h-11 items-center hover:text-foreground">Usage policy</Link></nav></div></footer>
    </main>
  );
}

