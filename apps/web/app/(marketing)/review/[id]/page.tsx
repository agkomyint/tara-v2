import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { MarketingPageShell } from "@/components/marketing/marketing-page-shell";
import { ReviewCard, Stars, when } from "@/components/reviews/review-card";
import { ShareButton } from "@/components/reviews/share-button";
import { buttonVariants } from "@/components/ui/button";
import { oneReview, RECOMMENDATION } from "@/lib/reviews/public";

export const revalidate = 60;

type Props = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const found = await oneReview((await params).id);
  if (!found) return { title: "Review not found", robots: { index: false } };
  const { review } = found;
  const title = `${review.title} · ${review.itemName}`;
  const description = `${"★".repeat(review.stars)} ${review.body}`.slice(0, 200);
  return { title, description, openGraph: { title, description, type: "article" }, twitter: { card: "summary_large_image", title, description } };
}

export default async function Page({ params }: Props) {
  const found = await oneReview((await params).id);
  if (!found) notFound();
  const { review, item, more } = found;
  const facts = [
    review.recommendation ? RECOMMENDATION[review.recommendation] : null,
    review.context.relationship,
    review.context.duration,
    review.context.firstHand === true ? "First-hand" : null,
    review.experienceDate ? `Visited ${when(review.experienceDate)}` : null,
    review.price ? `Paid ${review.price.amount} ${review.price.currency}` : null,
  ].filter(Boolean) as string[];
  const schema = {
    "@context": "https://schema.org",
    "@type": "Review",
    name: review.title,
    reviewBody: review.body,
    datePublished: review.createdAt,
    author: { "@type": "Person", name: review.author.name },
    reviewRating: { "@type": "Rating", ratingValue: review.stars, bestRating: 5, worstRating: 1 },
    itemReviewed: { "@type": "Thing", name: review.itemName },
  };
  return (
    <MarketingPageShell>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(schema).replace(/</g, "\\u003c") }} />
      <article className="mx-auto max-w-2xl">
        <Link href="/review" className="text-sm text-muted-foreground hover:text-foreground">
          ← All reviews
        </Link>
        <p className="mt-6 text-sm text-muted-foreground">
          {review.itemName}
          {review.place ? ` · ${review.place}` : ""} · {review.kind}
        </p>
        <h1 className="mt-2 text-3xl font-semibold leading-tight tracking-tight sm:text-4xl">{review.title}</h1>
        <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2">
          <Stars value={review.stars} className="text-2xl" />
          <span className="text-sm text-muted-foreground">
            {review.author.name} · {when(review.createdAt)}
            {review.edited ? " · edited" : ""}
          </span>
          <span className="ml-auto">
            <ShareButton title={review.title} />
          </span>
        </div>
        {facts.length > 0 && (
          <ul className="mt-5 flex flex-wrap gap-2">
            {facts.map((fact) => (
              <li key={fact} className="rounded-full border border-border px-3 py-1 text-xs text-muted-foreground">
                {fact}
              </li>
            ))}
          </ul>
        )}
        <p className="mt-6 whitespace-pre-line text-base leading-relaxed">{review.body}</p>
        {(review.pros.length > 0 || review.cons.length > 0) && (
          <div className="mt-6 grid gap-4 sm:grid-cols-2">
            {review.pros.length > 0 && (
              <div className="rounded-xl border border-border p-4">
                <h2 className="text-sm font-medium">Liked</h2>
                <ul className="mt-2 space-y-1 text-sm text-foreground/80">
                  {review.pros.map((p) => (
                    <li key={p}>+ {p}</li>
                  ))}
                </ul>
              </div>
            )}
            {review.cons.length > 0 && (
              <div className="rounded-xl border border-border p-4">
                <h2 className="text-sm font-medium">Not so good</h2>
                <ul className="mt-2 space-y-1 text-sm text-foreground/80">
                  {review.cons.map((c) => (
                    <li key={c}>− {c}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
        {review.dimensions.length > 0 && (
          <dl className="mt-6 space-y-2">
            {review.dimensions.map((d) => (
              <div key={d.id} className="flex items-center justify-between gap-4 text-sm">
                <dt className="capitalize">{d.id.replace(/-/g, " ")}</dt>
                <dd className="flex items-center gap-3">
                  {d.note && <span className="text-muted-foreground">{d.note}</span>}
                  <Stars value={d.score} />
                </dd>
              </div>
            ))}
          </dl>
        )}
        <section className="mt-10 rounded-xl border border-border bg-muted/40 p-5">
          <p className="text-sm text-muted-foreground">All reviews of {item.name}</p>
          <p className="mt-1 flex items-center gap-3">
            <span className="text-2xl font-semibold">{item.average.toFixed(1)}</span>
            <Stars value={Math.round(item.average)} />
            <span className="text-sm text-muted-foreground">
              from {item.count} {item.count === 1 ? "review" : "reviews"}
            </span>
          </p>
        </section>
        {more.length > 0 && (
          <section className="mt-8">
            <h2 className="text-lg font-medium">More about {item.name}</h2>
            <div className="mt-3 space-y-3">
              {more.map((other) => (
                <ReviewCard key={other.id} review={other} />
              ))}
            </div>
          </section>
        )}
        <section className="mt-10 rounded-xl border border-border p-6 text-center">
          <h2 className="text-lg font-medium">Been there? Say what you think.</h2>
          <p className="mx-auto mt-2 max-w-md text-sm text-muted-foreground">Sign in to write your own review, search everyone else&rsquo;s and share them.</p>
          <Link href="/login?next=/chat" className={`${buttonVariants({ variant: "accent" })} mt-4 min-h-10`}>
            Sign in
          </Link>
        </section>
      </article>
    </MarketingPageShell>
  );
}
