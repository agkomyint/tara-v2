"use client";

import type { ReactNode } from "react";

/** A time in the viewer's own zone. The server renders it in its zone, so the text may change after load. */
export function When({ iso, withDay = true }: { iso: string; withDay?: boolean }) {
  return <time dateTime={iso} suppressHydrationWarning>{new Date(iso).toLocaleString(undefined, withDay ? { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" } : { hour: "numeric", minute: "2-digit" })}</time>;
}

/** The start as two short lines: "Tue 2" and "3:00 PM". */
export function WhenStacked({ iso }: { iso: string }) {
  const date = new Date(iso);
  return <time dateTime={iso} suppressHydrationWarning className="flex flex-col leading-tight">
    <span className="text-sm font-medium">{date.toLocaleDateString(undefined, { weekday: "short", day: "numeric" })}</span>
    <span className="text-sm text-muted-foreground">{date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}</span>
  </time>;
}

const TONES = ["bg-accent text-accent-foreground", "bg-foreground text-background", "bg-muted text-foreground ring-1 ring-border", "bg-chart-3 text-background"];
const toneOf = (name: string) => TONES[[...name].reduce((sum, char) => sum + char.charCodeAt(0), 0) % TONES.length];

/** A round initial for a person. Nobody uploads a photo here, so everyone gets a letter. */
export function Face({ name, size = "md" }: { name: string; size?: "sm" | "md" }) {
  return <span aria-hidden="true" className={`inline-flex shrink-0 select-none items-center justify-center rounded-full font-semibold ring-2 ring-background ${size === "sm" ? "size-7 text-xs" : "size-9 text-sm"} ${toneOf(name)}`}>
    {(name.trim()[0] ?? "?").toUpperCase()}
  </span>;
}

/** Who is in, then a dashed circle for each place still free. */
export function Seats({ names, free }: { names: string[]; free: number }) {
  return <span className="inline-flex items-center" role="img" aria-label={`${names.length} in, ${free} ${free === 1 ? "place" : "places"} left`}>
    <span className="flex -space-x-2">
      {names.map((name, index) => <Face key={`${name}-${index}`} name={name} size="sm" />)}
      {Array.from({ length: free }, (_, index) => <span key={index} aria-hidden="true" className="size-7 rounded-full border-2 border-dashed border-border bg-background" />)}
    </span>
  </span>;
}

/** A pulsing dot and "Live". */
export function LiveDot({ label = "Live" }: { label?: string }) {
  return <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-accent">
    <span className="relative flex size-2" aria-hidden="true"><span className="absolute inline-flex size-full animate-ping rounded-full bg-accent opacity-60 motion-reduce:hidden" /><span className="relative inline-flex size-2 rounded-full bg-accent" /></span>
    {label}
  </span>;
}

export function Section({ id, title, hint, action, children }: { id?: string; title: string; hint?: ReactNode; action?: ReactNode; children: ReactNode }) {
  return <section id={id} aria-label={title} className="scroll-mt-6 space-y-4">
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div className="space-y-1">
        <h2 className="text-xl font-semibold tracking-tight">{title}</h2>
        {hint ? <p className="text-sm text-muted-foreground">{hint}</p> : null}
      </div>
      {action}
    </div>
    {children}
  </section>;
}
