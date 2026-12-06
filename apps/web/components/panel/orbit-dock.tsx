"use client";

import { useState } from "react";
import { ArrowLeftRight, ChevronDown, Ellipsis, LayoutGrid, Orbit, PanelLeftClose, PanelRightClose, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { ScrollArea } from "@/components/ui/scroll-area";
import { ORBIT_APPS, type AppId } from "@/lib/orbit/apps";
import { useOrbitPrefs } from "@/lib/orbit/prefs";

type DockProps = {
  tabs: AppId[];
  active: AppId | null;
  unseen: boolean;
  onLaunch: (app: AppId) => void;
  onHome: () => void;
  onCloseAll: () => void;
};

/** More than this many open apps gets a close-all button. */
const MANY = 5;

const ITEM = "group relative flex w-12 shrink-0 flex-col items-center gap-0.5 py-1 rounded-lg text-[length:var(--orbit-label)] leading-tight outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset";

/** Home and the open apps, as named icons. The one being shown is filled in. */
function DockItems({ tabs, active, unseen, onLaunch, onHome, onCloseAll }: DockProps) {
  const tone = (shown: boolean) => shown ? "bg-muted font-medium text-foreground" : "bg-transparent text-muted-foreground hover:bg-muted/60 hover:text-foreground";
  return <>
    <button type="button" aria-current={active ? undefined : "page"} onClick={onHome} className={`${ITEM} ${tone(!active)}`}>
      <span className={`grid size-8 place-items-center rounded-[27%] border border-border bg-background text-foreground`}><LayoutGrid className="size-4" aria-hidden="true" /></span>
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
    {tabs.length > MANY ? <button type="button" aria-label="Close all open apps" title="Close all" onClick={onCloseAll} className={`${ITEM} text-muted-foreground hover:bg-muted/60 hover:text-foreground`}>
      <span className="grid size-8 place-items-center rounded-[27%] border border-border bg-background"><X className="size-4" aria-hidden="true" /></span>
      Close all
    </button> : null}
  </>;
}

type RailProps = DockProps & {
  side: "left" | "right";
  onClose: (app: AppId) => void;
  onSwap: () => void;
  onHide: () => void;
};

const RAIL_BUTTON = "grid place-items-center rounded-lg outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset";

/** Wide screens: Orbit's own controls, down its side. All apps, the open apps, then moving and hiding Orbit. */
export function OrbitRail({ tabs, active, unseen, onLaunch, onHome, onCloseAll, side, onClose, onSwap, onHide }: RailProps) {
  const slim = useOrbitPrefs().rail === "slim";
  const size = `${RAIL_BUTTON} ${slim ? "size-9" : "size-11"}`;
  const Hide = side === "right" ? PanelRightClose : PanelLeftClose;
  const quiet = `${size} bg-transparent text-muted-foreground/60 hover:text-foreground`;
  return <nav aria-label="Open apps" className={`hidden shrink-0 flex-col items-center bg-background lg:flex ${slim ? "w-11" : "w-14"}`}>
    <div className="grid h-12 w-full shrink-0 place-items-center">
      <button type="button" aria-label="All apps" title="All apps" aria-current={active ? undefined : "page"} onClick={onHome} className={`${size} ${active ? "bg-transparent text-muted-foreground hover:text-foreground" : "bg-muted text-foreground"}`}><LayoutGrid className="size-5" aria-hidden="true" /></button>
    </div>
    <ScrollArea className="w-full flex-1">
      <ul className="flex flex-col items-center gap-1 py-2">
        {tabs.map((app) => {
          const { name, icon: Icon } = ORBIT_APPS[app];
          const fresh = app === "artifacts" && unseen;
          const shown = active === app;
          return <li key={app} className="group relative flex w-full justify-center">
            {/* Every open app gets a dot on the outer edge, like the Mac Dock; the shown one is lifted. */}
            <span aria-hidden="true" className={`absolute top-1/2 size-1 -translate-y-1/2 rounded-full ${side === "right" ? "left-1" : "right-1"} ${shown ? "bg-foreground" : "bg-foreground/40"}`} />
            <button type="button" aria-label={fresh ? `${name}, something new` : name} title={name} aria-current={shown ? "page" : undefined} onClick={() => onLaunch(app)} className={`${size} ${shown ? "bg-muted" : "bg-transparent"}`}>
              <span className={`orbit-icon orbit-icon-${app} grid place-items-center ${slim ? "size-7" : "size-9"}`}><Icon className={slim ? "size-3.5" : "size-[1.125rem]"} strokeWidth={1.75} aria-hidden="true" /></span>
            </button>
            {fresh ? <span className="pointer-events-none absolute bottom-0 right-2 size-2.5 rounded-full border-2 border-background bg-accent" /> : null}
            <button type="button" aria-label={`Close ${name}`} title={`Close ${name}`} onClick={() => onClose(app)} className={`invisible absolute top-0 right-0.5 grid size-4 place-items-center rounded-full border border-border bg-background text-foreground outline-none group-focus-within:visible group-hover:visible focus-visible:ring-2 focus-visible:ring-ring ${shown ? "[@media(hover:none)]:visible" : ""}`}><X className="size-2.5" aria-hidden="true" /></button>
          </li>;
        })}
      </ul>
    </ScrollArea>
    {/* Moving, hiding and closing are used rarely, so they wait behind one quiet button. */}
    <div className="flex shrink-0 flex-col items-center py-2">
      <DropdownMenu>
        <DropdownMenuTrigger render={<button type="button" aria-label="Orbit options" title="Orbit options" className={quiet} />}>
          <Ellipsis className="size-4" aria-hidden="true" />
        </DropdownMenuTrigger>
        <DropdownMenuContent side={side === "right" ? "left" : "right"} align="end">
          <DropdownMenuItem onClick={onSwap}><ArrowLeftRight aria-hidden="true" />{side === "right" ? "Move to the left" : "Move to the right"}</DropdownMenuItem>
          <DropdownMenuItem onClick={onHide}><Hide aria-hidden="true" />Hide Orbit</DropdownMenuItem>
          {tabs.length ? <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={onCloseAll}><X aria-hidden="true" />Close all apps</DropdownMenuItem>
          </> : null}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  </nav>;
}

/** Small screens: the top bar shows the app's icon and name, and tapping it opens the switcher. */
export function OrbitSwitcher({ onLaunch, onHome, ...props }: DockProps) {
  const [open, setOpen] = useState(false);
  const app = props.active ? ORBIT_APPS[props.active] : null;
  const Icon = app?.icon ?? Orbit;

  return <div className="flex min-w-0 lg:hidden" onKeyDown={(event) => { if (event.key === "Escape") setOpen(false); }}>
    <Button type="button" variant="ghost" size="sm" className="relative min-w-0 gap-1.5 px-1" aria-expanded={open} aria-label={`${app?.name ?? "Orbit"}, switch app${props.unseen ? ", something new" : ""}`} onClick={() => setOpen(!open)}>
      <span className={`grid size-6 shrink-0 place-items-center ${props.active ? `orbit-icon orbit-icon-${props.active}` : "rounded-[27%] bg-muted"}`}><Icon className="size-3.5" aria-hidden="true" /></span>
      <span className="orbit-switcher-name truncate text-[length:var(--orbit-title)] font-medium">{app?.name ?? "Orbit"}</span>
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
