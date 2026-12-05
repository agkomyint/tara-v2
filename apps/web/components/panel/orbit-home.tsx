"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { Lock, Search } from "lucide-react";

import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { ORBIT_APPS, searchApps, type AppId } from "@/lib/orbit/apps";

/** Orbit's start screen: find an app, or tap its icon. Signed out, apps that need an account sit apart. */
export function OrbitHome({ guest, unseen, tabs, onLaunch }: { guest: boolean; unseen: boolean; tabs: AppId[]; onLaunch: (app: AppId) => void }) {
  const [query, setQuery] = useState("");
  const pathname = usePathname();
  const found = searchApps(query);
  const open = found.filter((app) => !guest || !ORBIT_APPS[app].needsAccount);
  const locked = found.filter((app) => guest && ORBIT_APPS[app].needsAccount);

  const grid = (apps: AppId[], isLocked: boolean) => <ul className="grid grid-cols-[repeat(auto-fill,minmax(5rem,1fr))] gap-x-2 gap-y-5">
    {apps.map((app) => {
      const { name, note, icon: Icon } = ORBIT_APPS[app];
      const fresh = app === "artifacts" && unseen;
      const running = tabs.includes(app);
      return <li key={app} className="flex justify-center">
        <button type="button" title={note} aria-label={`${name}${isLocked ? ", needs an account" : ""}${fresh ? ", something new" : ""}${running ? ", running" : ""}`} onClick={() => onLaunch(app)} className="group flex w-20 flex-col items-center gap-1.5 rounded-xl py-1 outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <span className="relative motion-safe:transition-transform motion-safe:duration-150 motion-safe:group-hover:scale-105 motion-safe:group-active:scale-95">
            <span className={`orbit-icon orbit-icon-${app} grid size-15 place-items-center ${isLocked ? "opacity-50" : ""}`}>
              <Icon className="size-7" strokeWidth={1.75} aria-hidden="true" />
            </span>
            {isLocked ? <span className="absolute -right-1 -bottom-1 grid size-5 place-items-center rounded-full border border-border bg-card text-muted-foreground"><Lock className="size-3" aria-hidden="true" /></span> : null}
            {fresh ? <span className="absolute -top-1 -right-1 size-3 rounded-full border-2 border-background bg-accent" /> : null}
            {running ? <span className="absolute -bottom-1 -left-1 size-3 rounded-full border-2 border-background bg-accent" aria-hidden="true" title={`${name} is running`} /> : null}
          </span>
          <span className="max-w-full truncate text-xs text-foreground">{name}</span>
        </button>
      </li>;
    })}
  </ul>;

  return <ScrollArea className="flex-1">
    <div className="mx-auto w-full max-w-md space-y-6 p-4">
      <form role="search" onSubmit={(event) => { event.preventDefault(); if (query.trim() && found[0]) onLaunch(found[0]); }} className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <Input type="search" aria-label="Search apps" placeholder="Search apps" autoComplete="off" value={query} onChange={(event) => setQuery(event.target.value)} className="h-10 rounded-full pl-9" />
      </form>
      {found.length === 0 ? <p role="status" className="text-center text-sm text-muted-foreground">No app matches “{query.trim()}”.</p> : null}
      {open.length ? grid(open, false) : null}
      {locked.length ? <section aria-label="With an account" className="space-y-4">
        <h3 className="flex items-center gap-3 text-xs text-muted-foreground before:h-px before:flex-1 before:bg-border after:h-px after:flex-1 after:bg-border">With an account</h3>
        {grid(locked, true)}
        <p className="text-center text-xs text-muted-foreground"><Link href={`/login?next=${encodeURIComponent(pathname)}`} className="inline-block py-2 text-foreground underline underline-offset-2">Sign in</Link> to use these.</p>
      </section> : null}
    </div>
  </ScrollArea>;
}
