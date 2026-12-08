import type { PhotoCredit } from "@/lib/orbit/openverse";
import { safeHttpUrl } from "@/lib/safe-url";

/** Names the maker of an online wallpaper, wherever it is shown. */
export function CreditLine({ credit, className = "" }: { credit: PhotoCredit; className?: string }) {
  return <p className={`truncate text-xs text-muted-foreground ${className}`}>
    {safeHttpUrl(credit.page) ? <a href={safeHttpUrl(credit.page)} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">{credit.title}</a> : credit.title} by {credit.creator} · {credit.license}
  </p>;
}
