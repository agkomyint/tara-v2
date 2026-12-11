import type { Metadata } from "next";
import Link from "next/link";

import { ReviewCard } from "@/components/reviews/review-card";
import { MarketingPageShell } from "@/components/marketing/marketing-page-shell";
import { buttonVariants } from "@/components/ui/button";
import { latestReviews } from "@/lib/reviews/public";

export const metadata: Metadata = {
  title: "Reviews by Tara members",
  description: "What members think of places, food, products and apps. Read the newest here; sign in to read them all.",
};

export const revalidate = 60;

export default async function Page() {
  const reviews = await latestReviews();
  return (
    <MarketingPageShell>
      <div className="mx-auto max-w-2xl">
        <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">Reviews</h1>
        <p className="mt-3 text-muted-foreground">What members honestly think of the places and things they have used. The five newest are open to everyone.</p>
        <div className="mt-8 space-y-4">
          {reviews === null ? (
            <p className="text-muted-foreground">Reviews cannot be loaded right now. Try again in a moment.</p>
          ) : reviews.length === 0 ? (
            <p className="text-muted-foreground">Nothing has been reviewed yet.</p>
          ) : (
            reviews.map((review) => <ReviewCard key={review.id} review={review} />)
          )}
        </div>
        <div className="mt-8 rounded-xl border border-border bg-muted/40 p-6 text-center">
          <h2 className="text-lg font-medium">Want to read the rest?</h2>
          <p className="mx-auto mt-2 max-w-md text-sm text-muted-foreground">Sign in to search every review, see how places compare, and write your own.</p>
          <Link href="/login?next=/chat" className={`${buttonVariants({ variant: "accent" })} mt-4 min-h-10`}>
            Sign in to see more
          </Link>
        </div>
      </div>
    </MarketingPageShell>
  );
}
