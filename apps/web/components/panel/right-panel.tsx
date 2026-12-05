"use client";

import { useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { ArrowLeftRight, PanelLeftClose, PanelRightClose, X } from "lucide-react";

import { FULL } from "@/components/panel/add-pictures";
import { ArtifactsApp } from "@/components/panel/artifacts-app";
import { BagApp } from "@/components/panel/bag-app";
import { CalendarApp } from "@/components/panel/calendar-app";
import { ReviewsApp } from "@/components/panel/reviews-app";
import { LinuxApp } from "@/components/panel/linux-app";
import { MessagesApp } from "@/components/panel/messages-app";
import { NoiseApp } from "@/components/panel/noise-app";
import { NotesApp } from "@/components/panel/notes-app";
import { OrbitDock, OrbitSwitcher } from "@/components/panel/orbit-dock";
import { OrbitHome } from "@/components/panel/orbit-home";
import { PaintApp } from "@/components/panel/paint-app";
import { CreditLine } from "@/components/panel/photo-credit";
import { PicturesApp } from "@/components/panel/pictures-app";
import { SettingsApp } from "@/components/panel/settings-app";
import { SpacesApp } from "@/components/panel/spaces-app";
import { Button } from "@/components/ui/button";
import { ORBIT_APPS } from "@/lib/orbit/apps";
import { stopLinux } from "@/lib/orbit/linux";
import { useOrbitPrefs } from "@/lib/orbit/prefs";
import type { Picture } from "@/lib/pictures";
import { isWide, usePanelStore } from "@/stores/panel-store";
import { useWorkspaceStore } from "@/stores/workspace-store";

type Layout = { width: number; side: "left" | "right" };

const LAYOUT_KEY = "tara:v2:panel-layout";
const MIN = 25;
const MAX = 75;
const NORMAL = 44;

const clampWidth = (percent: number) => Math.min(MAX, Math.max(MIN, Math.round(percent)));

function savedLayout(): Layout {
  try {
    const saved = JSON.parse(localStorage.getItem(LAYOUT_KEY) ?? "null") as Partial<Layout> | null;
    return { width: clampWidth(saved?.width ?? NORMAL), side: saved?.side === "left" ? "left" : "right" };
  } catch {
    return { width: NORMAL, side: "right" };
  }
}

/** Orbit, the panel beside the chat: apps with a dock, and what they make goes into the message. */
export function RightPanel({ onText }: { onText: (text: string) => void }) {
  const tabs = usePanelStore((state) => state.tabs);
  const active = usePanelStore((state) => state.active);
  const launch = usePanelStore((state) => state.launch);
  const home = usePanelStore((state) => state.home);
  const closeTab = usePanelStore((state) => state.closeTab);
  const setOpen = usePanelStore((state) => state.setOpen);
  const unseen = usePanelStore((state) => state.unseen);
  const guest = useWorkspaceStore((state) => state.viewer.status === "guest");
  // The panel is only drawn in the browser, so the saved layout can be read at once.
  const [layout, setLayoutState] = useState<Layout>(savedLayout);
  const prefs = useOrbitPrefs();
  const [dragging, setDragging] = useState(false);
  // Where the shown app draws its menu and main buttons.
  const [bar, setBar] = useState<HTMLDivElement | null>(null);
  const dock = { tabs, active, unseen, onLaunch: launch, onHome: home };

  const setLayout = (next: Layout) => {
    setLayoutState(next);
    try { localStorage.setItem(LAYOUT_KEY, JSON.stringify(next)); } catch { /* private mode: keep it for this visit */ }
  };

  // Dragging the edge stretches the panel; the width follows the pointer across the whole chat area.
  const startDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const area = event.currentTarget.parentElement?.parentElement?.getBoundingClientRect();
    if (!area || event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    setDragging(true);
    const side = layout.side;
    let width = layout.width;
    const move = (e: globalThis.PointerEvent) => {
      const px = side === "right" ? area.right - e.clientX : e.clientX - area.left;
      width = clampWidth((px / area.width) * 100);
      setLayoutState({ width, side });
    };
    const end = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      setDragging(false);
      setLayout({ width, side });
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  };
  const nudge = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const grow = layout.side === "right" ? "ArrowLeft" : "ArrowRight";
    const shrink = layout.side === "right" ? "ArrowRight" : "ArrowLeft";
    if (event.key !== grow && event.key !== shrink) return;
    event.preventDefault();
    setLayout({ ...layout, width: clampWidth(layout.width + (event.key === grow ? 4 : -4)) });
  };

  /** On a small screen the panel covers the chat, so it steps aside to show what was added. */
  const show = () => {
    if (!isWide()) setOpen(false, false);
  };
  const add = (picture: Picture) => {
    const { keep, attach } = usePanelStore.getState();
    keep(picture);
    if (!attach(picture)) return FULL;
    show();
    return null;
  };

  /** Small screens: pulling the handle down shuts the sheet, and so does tapping it. */
  const pull = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const from = event.clientY;
    const end = (e: globalThis.PointerEvent) => {
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      if (e.type === "pointerup" && e.clientY - from > 40) setOpen(false, false);
    };
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  };

  return <>
  <div className="fixed inset-0 z-40 bg-black/40 lg:hidden" aria-hidden="true" onClick={() => setOpen(false, false)} />
  <aside aria-label="Orbit" data-orbit-icons={prefs.icons} data-orbit-shape={prefs.shape} data-orbit-icon-size={prefs.iconSize} data-orbit-text={prefs.textSize} style={{ "--panel-w": `${layout.width}%` } as CSSProperties} className={`fixed inset-x-0 bottom-0 z-50 flex min-h-0 w-full flex-col overflow-hidden bg-background pb-[env(safe-area-inset-bottom)] shadow-lg max-lg:motion-safe:animate-in max-lg:motion-safe:slide-in-from-bottom lg:relative lg:inset-auto lg:z-auto lg:h-auto lg:w-[var(--panel-w)] lg:max-w-[calc(100%-22.5rem)] lg:shrink-0 lg:rounded-none lg:border-t-0 lg:pt-0 lg:pb-0 lg:shadow-none ${active ? "h-dvh pt-[env(safe-area-inset-top)]" : "h-[75dvh] rounded-t-3xl border-t border-border"} ${layout.side === "left" ? "lg:order-first lg:border-r" : "lg:border-l"}`}>
    <button type="button" aria-label="Close Orbit" onClick={() => setOpen(false, false)} onPointerDown={pull} className="flex h-5 shrink-0 touch-none items-center justify-center outline-none focus-visible:bg-muted lg:hidden"><span className="h-1 w-10 rounded-full bg-muted-foreground/40" /></button>
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize Orbit"
      aria-valuemin={MIN}
      aria-valuemax={MAX}
      aria-valuenow={layout.width}
      tabIndex={0}
      title="Drag to resize. Double-click to reset."
      onPointerDown={startDrag}
      onDoubleClick={() => setLayout({ ...layout, width: NORMAL })}
      onKeyDown={nudge}
      className={`group absolute inset-y-0 z-10 hidden w-2 cursor-col-resize touch-none lg:block focus-visible:outline-none ${layout.side === "right" ? "left-0" : "right-0"}`}
    >
      <span className={`absolute inset-y-0 w-0.5 transition-colors group-hover:bg-ring group-focus-visible:bg-ring ${dragging ? "bg-ring" : "bg-transparent"} ${layout.side === "right" ? "left-0" : "right-0"}`} />
    </div>
    {dragging ? <div className="fixed inset-0 z-[60] cursor-col-resize" aria-hidden="true" /> : null}
    <div className="relative flex h-10 shrink-0 items-center gap-1 border-b border-border px-2">
      {/* The app's own controls sit on the left with its name; Orbit's sit on the right. */}
      <div className="flex min-w-0 items-center gap-1">
        {tabs.length ? <OrbitSwitcher {...dock} /> : null}
        <h2 className={`min-w-0 truncate pl-2 text-[length:var(--orbit-title)] font-medium ${tabs.length ? "hidden lg:block" : ""}`}>{active ? ORBIT_APPS[active].name : "Orbit"}</h2>
        {active ? <Button type="button" size="icon-xs" variant="ghost" aria-label={`Close ${ORBIT_APPS[active].name}`} title={`Close ${ORBIT_APPS[active].name}`} onClick={() => { if (active === "linux") stopLinux(); closeTab(active); }}><X className="size-3.5" aria-hidden="true" /></Button> : null}
      </div>
      <div ref={setBar} className="@container flex min-w-0 flex-1 items-center gap-1" />
      <Button type="button" size="icon-xs" variant="ghost" className="hidden lg:inline-flex" aria-label={layout.side === "right" ? "Move Orbit to the left" : "Move Orbit to the right"} title="Move to the other side" onClick={() => setLayout({ ...layout, side: layout.side === "right" ? "left" : "right" })}><ArrowLeftRight className="size-4" aria-hidden="true" /></Button>
      <Button type="button" size="icon-xs" variant="ghost" className="hidden lg:inline-flex" aria-label="Hide Orbit" title="Hide Orbit" onClick={() => setOpen(false, true)}>{layout.side === "right" ? <PanelRightClose className="size-4" aria-hidden="true" /> : <PanelLeftClose className="size-4" aria-hidden="true" />}</Button>
    </div>
    <div className={`flex min-h-0 flex-1 ${layout.side === "left" ? "flex-row-reverse" : ""}`}>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        {active ? null : <div className={`relative flex min-h-0 flex-1 flex-col bg-cover bg-center ${prefs.wallpaper === "photo" ? "" : `orbit-wallpaper-${prefs.wallpaper}`}`} style={prefs.wallpaper === "photo" && prefs.photo ? { backgroundImage: `url("${prefs.photo}")` } : undefined}>
          {/* A veil over a photo keeps the app names readable. */}
          {prefs.wallpaper === "photo" ? <div className="absolute inset-0 bg-background/65" aria-hidden="true" /> : null}
          <div className="relative flex min-h-0 flex-1 flex-col"><OrbitHome guest={guest} unseen={unseen} tabs={tabs} onLaunch={launch} /></div>
          {prefs.wallpaper === "photo" && prefs.credit ? <CreditLine credit={prefs.credit} className="relative px-3 py-1" /> : null}
        </div>}
        {/* Open apps stay alive behind the one shown, so switching loses nothing. */}
        {tabs.map((app) => <div key={app} className={active === app ? "flex min-h-0 flex-1 flex-col" : "hidden"}>
          {app === "paint" ? <PaintApp bar={active === app ? bar : null} onAdd={add} />
            : app === "pictures" ? <PicturesApp onAdd={add} />
            : app === "notes" ? <NotesApp bar={active === app ? bar : null} onText={(text) => { onText(text); show(); }} />
            : app === "noise" ? <NoiseApp bar={active === app ? bar : null} onText={(text) => { onText(text); show(); }} />
            : app === "bag" ? <BagApp />
            : app === "messages" ? <MessagesApp bar={active === app ? bar : null} />
            : app === "calendar" ? <CalendarApp bar={active === app ? bar : null} />
            : app === "reviews" ? <ReviewsApp bar={active === app ? bar : null} />
            : app === "spaces" ? <SpacesApp bar={active === app ? bar : null} onText={(text) => { onText(text); show(); }} />
            : app === "settings" ? <SettingsApp />
            : app === "linux" ? (active === app ? <LinuxApp /> : null)
            : <ArtifactsApp onText={(text) => { onText(text); show(); }} />}
        </div>)}
      </div>
      {tabs.length ? <OrbitDock {...dock} side={layout.side} /> : null}
    </div>
  </aside>
  </>;
}
