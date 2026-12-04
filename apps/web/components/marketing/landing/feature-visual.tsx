import { ArrowUpRight, Check, FileText, QrCode, ShoppingBag, Star } from "lucide-react";

type FeatureVisualProps = { kind: "spaces" | "review" | "shop" };

/** Illustrative product moments, with no interactive controls or live data. */
export function FeatureVisual({ kind }: FeatureVisualProps) {
  return (
    <figure className="group relative mb-7 flex h-52 flex-col items-center justify-center gap-1 overflow-hidden sm:mb-0 lg:mb-7" aria-label={kind === "spaces" ? "Scan a Space and ask a question" : kind === "review" ? "A message to Tara becomes a review" : "A digital product is added to a shopping bag"}>
      <div aria-hidden="true" className="relative h-44 w-64 text-sm">
        {kind === "spaces" && <>
          <div className="absolute left-3 top-2 -rotate-6 rounded-2xl bg-card p-5 shadow-sm transition-transform duration-500 group-hover:rotate-0 motion-reduce:transition-none">
            <QrCode className="size-20 text-foreground/80" strokeWidth={1.2} />
            <p className="mt-2 text-center text-[11px] text-muted-foreground">Open a Space</p>
          </div>
          <div className="absolute right-0 top-16 w-40 rounded-xl border border-border bg-background p-3 shadow-sm transition-transform duration-500 group-hover:-translate-y-2 motion-reduce:transition-none">
            <p className="flex items-center justify-between text-xs font-medium">Corner Bakery <ArrowUpRight className="size-3 text-accent" /></p>
            <p className="mt-3 rounded-lg bg-muted px-2 py-1.5 text-[11px] text-muted-foreground">When do you open?</p>
            <p className="mt-2 text-[11px] text-foreground">Every morning at 6.</p>
          </div>
        </>}
        {kind === "review" && <>
          <div className="absolute left-3 top-1 w-36 -rotate-6 rounded-2xl rounded-bl-sm bg-card p-3 shadow-sm transition-transform duration-500 group-hover:rotate-0 motion-reduce:transition-none">
            <p className="text-[11px] leading-4 text-foreground">The room was spotless and the staff so kind. Breakfast was cold though.</p>
          </div>
          <div className="absolute right-0 top-[4.5rem] w-44 rounded-xl border border-border bg-background p-3 shadow-sm transition-transform duration-500 group-hover:-translate-y-2 motion-reduce:transition-none">
            <p className="text-xs font-medium">Hotel Sakura</p>
            <p className="mt-1 flex gap-0.5">{[1, 2, 3, 4].map((n) => <Star key={n} className="size-3 fill-accent text-accent" />)}<Star className="size-3 text-muted-foreground/40" /></p>
            <p className="mt-2 flex items-center gap-1 text-[11px] text-muted-foreground"><Check className="size-3 text-accent" />Kind staff</p>
            <p className="mt-1 text-[11px] text-muted-foreground">Breakfast was cold</p>
          </div>
        </>}
        {kind === "shop" && <>
          <div className="absolute left-5 top-1 flex h-36 w-28 -rotate-6 flex-col justify-between rounded-lg bg-card p-4 shadow-sm transition-transform duration-500 group-hover:rotate-0 motion-reduce:transition-none">
            <FileText className="size-8 text-accent" strokeWidth={1} />
            <div><p className="font-[family-name:var(--font-landing-serif)] text-xl">Field notes</p><p className="mt-1 text-[11px] text-muted-foreground">Digital notebook</p></div>
          </div>
          <div className="absolute right-0 top-20 w-40 rounded-xl border border-border bg-background p-3 shadow-sm transition-transform duration-500 group-hover:-translate-y-2 motion-reduce:transition-none">
            <p className="flex items-center gap-2 text-xs font-medium"><ShoppingBag className="size-4 text-accent" strokeWidth={1.4} />Your Bag</p>
            <p className="mt-3 text-[11px] text-muted-foreground">Field notes</p>
            <p className="mt-2 flex items-center gap-1 text-[11px] text-muted-foreground"><Check className="size-3" />Added to Bag</p>
          </div>
        </>}
      </div>
      <figcaption className="text-[11px] leading-4 text-muted-foreground">Illustrative</figcaption>
    </figure>
  );
}
