/** A craft's pictures (each credited and linked to Wikimedia Commons), its note and its sources: the same in Orbit and on the public page. */
import { ExternalLink, TriangleAlert } from "lucide-react";

import type { ReactNode } from "react";

import type { Craft, Picture } from "@/lib/crafts/client";
import { safeHttpUrl } from "@/lib/safe-url";

export function CraftPage({ craft, heading }: { craft: Craft; heading?: ReactNode }) {
  return <article className="space-y-4">
    <header>
      {heading ?? <h3 className="text-lg font-semibold">{craft.name}</h3>}
      <p className="text-sm text-muted-foreground">{craft.country}</p>
    </header>
    {craft.note ? <p role="note" className="flex gap-2 rounded-xl border border-border bg-muted/60 p-3 text-sm">
      <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />{craft.note}
    </p> : null}
    {craft.pictures.length ? <section aria-label="Pictures" className="grid grid-cols-1 gap-3 @sm:grid-cols-2">
      {craft.pictures.map((picture) => <PictureCard key={picture.page} picture={picture} />)}
    </section> : <p className="text-sm text-muted-foreground">No pictures yet.</p>}
    {craft.sources.length ? <section className="space-y-2">
      <h4 className="text-sm font-medium">Sources</h4>
      <ol className="space-y-2">
        {craft.sources.map((source) => <li key={source.url} className="rounded-xl border border-border bg-card p-3 text-sm">
          {safeHttpUrl(source.url) ? <a href={safeHttpUrl(source.url)} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-medium underline-offset-2 hover:underline">
            {source.title || source.url}<ExternalLink className="size-3.5 shrink-0" aria-hidden="true" />
          </a> : <span className="font-medium">{source.title}</span>}
          {source.snippet ? <p className="mt-1 line-clamp-3 text-xs text-muted-foreground">{source.snippet}</p> : null}
        </li>)}
      </ol>
    </section> : null}
  </article>;
}

/** A Commons picture with its title, author and licence, linked to its page there. */
export function PictureCard({ picture }: { picture: Picture }) {
  const page = safeHttpUrl(picture.page);
  const license = safeHttpUrl(picture.license_url);
  return <figure className="overflow-hidden rounded-xl border border-border bg-card">
    <a href={page} target="_blank" rel="noopener noreferrer" className="block aspect-[4/3] bg-muted">
      {/* eslint-disable-next-line @next/next/no-img-element -- a Wikimedia Commons file, credited below */}
      <img src={picture.picture} alt={picture.description || picture.title} loading="lazy" referrerPolicy="no-referrer" className="size-full object-cover" />
    </a>
    <figcaption className="space-y-0.5 p-3 text-xs text-muted-foreground">
      <span className="line-clamp-2 text-foreground">{picture.description || picture.title}</span>
      <span className="block truncate">
        {page ? <a href={page} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">{picture.title}</a> : picture.title}
        {picture.author ? ` by ${picture.author}` : ""}
        {picture.license ? <> · {license ? <a href={license} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">{picture.license}</a> : picture.license}</> : null}
      </span>
    </figcaption>
  </figure>;
}
