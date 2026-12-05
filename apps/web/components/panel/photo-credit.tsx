import type { PhotoCredit } from "@/lib/orbit/openverse";

/** Names the maker of an online wallpaper, wherever it is shown. */
export function CreditLine({ credit, className = "" }: { credit: PhotoCredit; className?: string }) {
  return <p className={`truncate text-xs text-muted-foreground ${className}`}>
    <a href={credit.page} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">{credit.title}</a> by {credit.creator} · {credit.license}
  </p>;
}
