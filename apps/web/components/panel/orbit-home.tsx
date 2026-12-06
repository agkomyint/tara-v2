"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, type MouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ChevronLeft, LayoutGrid, Lock, Pin, PinOff, Search } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { APP_GROUPS, APP_IDS, DOCK_MAX, ORBIT_APPS, searchApps, type AppId } from "@/lib/orbit/apps";
import { setOrbitPrefs, useOrbitPrefs } from "@/lib/orbit/prefs";

const GRIDS = {
  tight: "grid-cols-[repeat(auto-fill,minmax(4.5rem,1fr))] gap-x-1 gap-y-2",
  normal: "grid-cols-[repeat(auto-fill,minmax(5rem,1fr))] gap-x-2 gap-y-5",
  roomy: "grid-cols-[repeat(auto-fill,minmax(6.5rem,1fr))] gap-x-4 gap-y-8",
} as const;

/** Typing this anywhere but a text box opens search. ⌘K is the workspace's own search. */
const SEARCH_KEY = "/";

const typingSomewhere = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));

type HomeProps = { guest: boolean; unseen: boolean; tabs: AppId[]; onLaunch: (app: AppId) => void; bar: HTMLElement | null };

/**
 * Orbit's start screen, like a Mac: a Dock of the apps the person keeps, every other app one tile away in All apps,
 * grouped, and search on one key. Nothing is folded away and nothing is a wall of icons.
 */
export function OrbitHome({ guest, unseen, tabs, onLaunch, bar }: HomeProps) {
  const [view, setView] = useState<"dock" | "all">("dock");
  const [editing, setEditing] = useState(false);
  const [searching, setSearching] = useState(false);
  // A long press on a phone starts editing the Dock, as on an iPhone home screen; the tap that ends it opens nothing.
  // A finger that moves is scrolling, not pressing: moving 10px or any scroll lets go of the press.
  const press = useRef<{ timer: number; fired: boolean; x: number; y: number; stop: () => void } | null>(null);
  const endPress = () => {
    const held = press.current;
    if (!held) return;
    window.clearTimeout(held.timer);
    held.stop();
    if (!held.fired) press.current = null;
  };
  const startPress = (event: ReactPointerEvent) => {
    if (event.pointerType === "mouse") return;
    endPress();
    const scrolled = () => endPress();
    document.addEventListener("scroll", scrolled, { capture: true, passive: true });
    const held = { fired: false, timer: 0, x: event.clientX, y: event.clientY, stop: () => document.removeEventListener("scroll", scrolled, { capture: true }) };
    held.timer = window.setTimeout(() => { held.fired = true; held.stop(); setEditing(true); navigator.vibrate?.(10); }, 450);
    press.current = held;
  };
  const movePress = (event: ReactPointerEvent) => {
    const held = press.current;
    if (held && !held.fired && Math.hypot(event.clientX - held.x, event.clientY - held.y) > 10) endPress();
  };
  const pathname = usePathname();
  const prefs = useOrbitPrefs();
  const named = prefs.names === "shown";
  const pinned = prefs.dock;
  const locked = (app: AppId) => guest && ORBIT_APPS[app].needsAccount;

  const togglePin = (app: AppId) => {
    const next = pinned.includes(app) ? pinned.filter((one) => one !== app) : [...pinned, app].slice(0, DOCK_MAX);
    setOrbitPrefs({ ...prefs, dock: next });
  };

  useEffect(() => {
    const open = (event: KeyboardEvent) => {
      if (event.key !== SEARCH_KEY || event.metaKey || event.ctrlKey || event.altKey || typingSomewhere(event.target)) return;
      event.preventDefault();
      setSearching(true);
    };
    window.addEventListener("keydown", open);
    return () => window.removeEventListener("keydown", open);
  }, []);

  const tile = (app: AppId, { pinnable }: { pinnable: boolean }) => {
    const { name, note, icon: Icon } = ORBIT_APPS[app];
    const isLocked = locked(app);
    const fresh = app === "artifacts" && unseen;
    const running = tabs.includes(app);
    const kept = pinned.includes(app);
    const full = !kept && pinned.length >= DOCK_MAX;
    // A right-click, or a long press on a phone, pins and unpins, as on a Mac.
    const onContextMenu = pinnable ? (event: MouseEvent) => { event.preventDefault(); if (!press.current && !full) togglePin(app); } : undefined;
    return <li key={app} className="group relative flex justify-center">
      <button type="button" title={named ? note : name} onContextMenu={onContextMenu} onPointerDown={startPress} onPointerMove={movePress} onPointerUp={endPress} onPointerLeave={endPress} onPointerCancel={endPress} aria-label={`${name}${isLocked ? ", needs an account" : ""}${fresh ? ", something new" : ""}${running ? ", open" : ""}`} onClick={() => {
        if (press.current?.fired) { press.current = null; return; }
        if (!editing) onLaunch(app);
      }} className={`flex w-20 touch-manipulation flex-col items-center gap-1.5 rounded-xl py-1 outline-none select-none [-webkit-touch-callout:none] focus-visible:ring-2 focus-visible:ring-ring ${editing && pinnable ? "motion-safe:animate-[orbit-wiggle_0.3s_ease-in-out_infinite_alternate]" : ""}`}>
        <span className="relative motion-safe:transition-transform motion-safe:duration-150 motion-safe:group-hover:scale-105 motion-safe:group-active:scale-95">
          <span className={`orbit-icon orbit-icon-${app} grid size-15 place-items-center ${isLocked ? "opacity-50" : ""}`}>
            <Icon className="size-7" strokeWidth={1.75} aria-hidden="true" />
          </span>
          {isLocked ? <span className="absolute -right-1 -bottom-1 grid size-5 place-items-center rounded-full border border-border bg-card text-muted-foreground"><Lock className="size-3" aria-hidden="true" /></span> : null}
          {fresh ? <span className="absolute -top-1 -right-1 size-3 rounded-full border-2 border-background bg-accent" /> : null}
        </span>
        {named ? <span className="max-w-full truncate text-xs text-foreground">{name}</span> : null}
        {/* Open apps get a dot underneath, like the Mac Dock. */}
        <span aria-hidden="true" className={`size-1 rounded-full ${running ? "bg-foreground/70" : "bg-transparent"}`} />
      </button>
      {pinnable ? <button
        type="button"
        disabled={full}
        aria-label={kept ? `Remove ${name} from the Dock` : `Keep ${name} in the Dock`}
        title={full ? `The Dock holds ${DOCK_MAX} apps` : kept ? "Remove from Dock" : "Keep in Dock"}
        onClick={() => togglePin(app)}
        className={`absolute -top-1 right-1 grid size-7 place-items-center sm:size-6 rounded-full border border-border bg-card text-muted-foreground shadow-sm outline-none hover:text-foreground focus-visible:visible focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40 ${editing ? "visible" : "invisible [@media(hover:hover)]:group-hover:visible"}`}
      >
        {kept ? <PinOff className="size-3" aria-hidden="true" /> : <Pin className="size-3" aria-hidden="true" />}
      </button> : null}
    </li>;
  };

  const grid = (apps: AppId[], options: { pinnable: boolean }, extra?: ReactNode) =>
    <ul className={`grid ${GRIDS[prefs.spacing]}`}>{apps.map((app) => tile(app, options))}{extra}</ul>;

  const signIn = APP_IDS.some(locked) ? <p className="text-center text-xs text-muted-foreground">
    <Link href={`/login?next=${encodeURIComponent(pathname)}`} className="inline-block py-2 text-foreground underline underline-offset-2">Sign in</Link> to use the apps with a lock.
  </p> : null;

  // The Dock: what the person keeps, then anything open that is not kept, then the way to every app.
  const dockApps = [...pinned, ...tabs.filter((app) => !pinned.includes(app))];
  const allTile = <li className="flex justify-center">
    <button type="button" onClick={() => setView("all")} className="group flex w-20 flex-col items-center gap-1.5 rounded-xl py-1 outline-none focus-visible:ring-2 focus-visible:ring-ring">
      <span className="grid size-15 place-items-center rounded-[27%] border border-dashed border-border bg-background/60 text-muted-foreground motion-safe:transition-transform motion-safe:duration-150 motion-safe:group-hover:scale-105 group-hover:text-foreground">
        <LayoutGrid className="size-6" strokeWidth={1.75} aria-hidden="true" />
      </span>
      {named ? <span className="max-w-full truncate text-xs text-foreground">All apps</span> : null}
      <span aria-hidden="true" className="size-1" />
    </button>
  </li>;

  const searchButton = bar ? createPortal(
    <div className="ml-auto flex items-center">
      <Button type="button" variant="ghost" size="sm" onClick={() => setSearching(true)} aria-label="Search apps" aria-keyshortcuts={SEARCH_KEY} className="gap-2 text-muted-foreground">
        <Search className="size-4" aria-hidden="true" />
        <span className="hidden sm:inline">Search</span>
        <kbd className="hidden rounded border border-border px-1.5 font-mono text-[10px] sm:inline">{SEARCH_KEY}</kbd>
      </Button>
    </div>, bar) : null;

  return <div className="relative flex min-h-0 flex-1 flex-col">
    {searchButton}
    <ScrollArea className="flex-1">
      <div className="mx-auto w-full max-w-md space-y-6 p-4 pt-6">
        {view === "dock" ? <>
          <section aria-label="Dock">
            {grid(dockApps, { pinnable: true }, allTile)}
          </section>
          {editing ? <div className="flex justify-center">
            <Button type="button" variant="secondary" size="sm" onClick={() => setEditing(false)}>Done</Button>
          </div> : <p className="text-center text-xs leading-5 text-muted-foreground">Tara opens apps here when it has something to show you. <span className="[@media(hover:hover)]:hidden">Hold an app to change the Dock.</span></p>}
          {signIn}
        </> : <>
          <div className="flex items-center gap-2">
            <Button type="button" variant="ghost" size="icon-sm" aria-label="Back to the Dock" onClick={() => { setView("dock"); setEditing(false); }}><ChevronLeft aria-hidden="true" /></Button>
            <h3 className="flex-1 text-sm font-medium">All apps</h3>
            <Button type="button" variant={editing ? "secondary" : "ghost"} size="sm" aria-pressed={editing} onClick={() => setEditing(!editing)}>{editing ? "Done" : "Edit Dock"}</Button>
          </div>
          {APP_GROUPS.map(([group, label]) => {
            const apps = APP_IDS.filter((app) => ORBIT_APPS[app].group === group);
            return apps.length ? <section key={group} aria-label={label} className="space-y-3">
              <h4 className="text-xs text-muted-foreground">{label}</h4>
              {grid(apps, { pinnable: true })}
            </section> : null;
          })}
          {signIn}
        </>}
      </div>
    </ScrollArea>
    {searching ? <Spotlight guest={guest} onClose={() => setSearching(false)} onLaunch={(app) => { setSearching(false); onLaunch(app); }} /> : null}
  </div>;
}

/** Search over Orbit, like Spotlight: type, arrow to an app, Enter opens it, Escape goes back. */
function Spotlight({ guest, onClose, onLaunch }: { guest: boolean; onClose: () => void; onLaunch: (app: AppId) => void }) {
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const found = (query.trim() ? searchApps(query) : APP_IDS).slice(0, 8);
  const chosen = Math.min(picked, Math.max(0, found.length - 1));

  useEffect(() => { input.current?.focus(); }, []);

  return <div className="absolute inset-0 z-20 flex justify-center bg-background/70 p-4 pt-10 backdrop-blur-sm" onClick={onClose}>
    <div role="dialog" aria-label="Search apps" className="h-fit w-full max-w-md overflow-hidden rounded-2xl border border-border bg-card shadow-lg" onClick={(event) => event.stopPropagation()} onKeyDown={(event) => {
      if (event.key === "Escape") { event.preventDefault(); onClose(); }
      else if (event.key === "ArrowDown") { event.preventDefault(); setPicked(Math.min(chosen + 1, found.length - 1)); }
      else if (event.key === "ArrowUp") { event.preventDefault(); setPicked(Math.max(chosen - 1, 0)); }
    }}>
      <form role="search" className="relative border-b border-border" onSubmit={(event) => { event.preventDefault(); if (found[chosen]) onLaunch(found[chosen]); }}>
        <Search className="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <Input ref={input} type="search" aria-label="App name" placeholder="Search apps" autoComplete="off" value={query} onChange={(event) => { setQuery(event.target.value); setPicked(0); }} className="h-12 rounded-none border-0 bg-transparent pl-11 shadow-none focus-visible:ring-0" />
      </form>
      {found.length ? <ul role="listbox" aria-label="Apps" className="max-h-80 overflow-y-auto p-1.5">
        {found.map((app, index) => {
          const { name, note, icon: Icon, needsAccount } = ORBIT_APPS[app];
          return <li key={app} role="option" aria-selected={index === chosen}>
            <button type="button" onMouseEnter={() => setPicked(index)} onClick={() => onLaunch(app)} className={`flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left outline-none ${index === chosen ? "bg-muted" : "bg-transparent"}`}>
              <span className={`orbit-icon orbit-icon-${app} grid size-8 shrink-0 place-items-center`}><Icon className="size-4" strokeWidth={1.75} aria-hidden="true" /></span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm text-foreground">{name}</span>
                <span className="block truncate text-xs text-muted-foreground">{note}</span>
              </span>
              {guest && needsAccount ? <Lock className="size-3.5 shrink-0 text-muted-foreground" aria-label="Needs an account" /> : null}
            </button>
          </li>;
        })}
      </ul> : <p role="status" className="p-6 text-center text-sm text-muted-foreground">No app matches “{query.trim()}”.</p>}
    </div>
  </div>;
}
