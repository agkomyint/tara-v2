import Link from "next/link";

import type { PublicReview } from "@/lib/reviews/public";

export function Stars({ value, className = "" }: { value: number; className?: string }) {
  return (
    <span className={`inline-flex gap-0.5 text-accent ${className}`} role="img" aria-label={`${value} out of 5 stars`}>
      {[1, 2, 3, 4, 5].map((n) => (
        <span key={n} aria-hidden className={n <= value ? "" : "opacity-25"}>
          ★
        </span>
      ))}
    </span>
  );
}

export function when(iso: string) {
  return new Date(iso).toLocaleDateString("en", { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" });
}

/** A review in a list: it opens on its own page, which is also the link to share. */
export function ReviewCard({ review }: { review: PublicReview }) {
  return (
    <Link
      href={`/review/${review.id}`}
      className="block rounded-xl border border-border bg-card p-5 transition-colors hover:bg-muted/50 focus-visible:outline-2 focus-visible:outline-ring"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-sm text-muted-foreground">
            {review.itemName}
            {review.place ? ` · ${review.place}` : ""}
          </p>
          <h3 className="mt-1 text-lg font-medium leading-snug">{review.title}</h3>
        </div>
        <Stars value={review.stars} className="shrink-0 text-lg" />
      </div>
      <p className="mt-3 line-clamp-3 text-sm leading-relaxed text-foreground/80">{review.body}</p>
      <p className="mt-4 text-xs text-muted-foreground">
        {review.author.name} · {when(review.createdAt)}
      </p>
    </Link>
  );
}
