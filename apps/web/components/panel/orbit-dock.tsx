"use client";

import { useState } from "react";
import { ChevronDown, LayoutGrid, Orbit } from "lucide-react";

import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { ORBIT_APPS, type AppId } from "@/lib/orbit/apps";

type DockProps = {
  tabs: AppId[];
  active: AppId | null;
  unseen: boolean;
  onLaunch: (app: AppId) => void;
  onHome: () => void;
};

const ITEM = "group relative flex w-12 shrink-0 flex-col items-center gap-0.5 rounded-lg py-1 text-[length:var(--orbit-label)] leading-tight outline-none focus-visible:ring-2 focus-visible:ring-ring";

/** Home and the open apps, as named icons. The one being shown is filled in. */
function DockItems({ tabs, active, unseen, onLaunch, onHome }: DockProps) {
  const tone = (shown: boolean) => shown ? "bg-muted font-medium text-foreground" : "bg-transparent text-muted-foreground hover:bg-muted/60 hover:text-foreground";
  return <>
    <button type="button" aria-current={active ? undefined : "page"} onClick={onHome} className={`${ITEM} ${tone(!active)}`}>
      <span className="grid size-8 place-items-center rounded-[27%] border border-border bg-background text-foreground"><LayoutGrid className="size-4" aria-hidden="true" /></span>
      All apps
    </button>
    {tabs.map((app) => {
      const { name, icon: Icon } = ORBIT_APPS[app];
      const fresh = app === "artifacts" && unseen;
      return <button key={app} type="button" aria-label={fresh ? `${name}, something new` : name} aria-current={active === app ? "page" : undefined} onClick={() => onLaunch(app)} className={`${ITEM} ${tone(active === app)}`}>
        <span className={`orbit-icon orbit-icon-${app} grid size-8 place-items-center motion-safe:transition-transform motion-safe:group-active:scale-95`}><Icon className="size-4" strokeWidth={1.75} aria-hidden="true" /></span>
        <span className="max-w-full truncate">{name}</span>
        {fresh ? <span className="absolute top-0 right-1 size-2.5 rounded-full border-2 border-card bg-accent" /> : null}
      </button>;
    })}
  </>;
}

/** Wide screens: a full-height rail at the outer edge of Orbit. */
export function OrbitDock({ side, ...props }: DockProps & { side: "left" | "right" }) {
  return <ScrollArea className={`hidden w-14 shrink-0 border-border bg-card lg:block ${side === "left" ? "border-r" : "border-l"}`}>
    <nav aria-label="Open apps" className="flex flex-col items-center gap-1 py-2">
      <DockItems {...props} />
    </nav>
  </ScrollArea>;
}

/** Small screens: the top bar shows the app's icon and name, and tapping it opens the switcher. */
export function OrbitSwitcher({ onLaunch, onHome, ...props }: DockProps) {
  const [open, setOpen] = useState(false);
  const app = props.active ? ORBIT_APPS[props.active] : null;
  const Icon = app?.icon ?? Orbit;

  return <div className="flex min-w-0 lg:hidden" onKeyDown={(event) => { if (event.key === "Escape") setOpen(false); }}>
    <Button type="button" variant="ghost" size="sm" className="relative min-w-0 gap-1.5 px-1" aria-expanded={open} aria-label={`${app?.name ?? "Orbit"}, switch app${props.unseen ? ", something new" : ""}`} onClick={() => setOpen(!open)}>
      <span className={`grid size-6 shrink-0 place-items-center ${props.active ? `orbit-icon orbit-icon-${props.active}` : "rounded-[27%] bg-muted"}`}><Icon className="size-3.5" aria-hidden="true" /></span>
      <span className="truncate text-[length:var(--orbit-title)] font-medium">{app?.name ?? "Orbit"}</span>
      <ChevronDown className={`size-4 motion-safe:transition-transform ${open ? "rotate-180" : ""}`} aria-hidden="true" />
      {props.unseen ? <span className="absolute top-0 left-5 size-2.5 rounded-full border-2 border-background bg-accent" /> : null}
    </Button>
    {open ? <>
      <div className="fixed inset-0 z-20" aria-hidden="true" onClick={() => setOpen(false)} />
      <nav aria-label="Open apps" className="absolute inset-x-0 top-full z-30 flex flex-wrap items-start gap-2 border-b border-border bg-card p-3 shadow-lg">
        <DockItems {...props} onLaunch={(next) => { setOpen(false); onLaunch(next); }} onHome={() => { setOpen(false); onHome(); }} />
      </nav>
    </> : null}
  </div>;
}
