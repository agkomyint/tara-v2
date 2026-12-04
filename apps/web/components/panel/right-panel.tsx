"use client";

import { useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { ArrowLeftRight, Backpack, Blocks, Brush, Images, LayoutGrid, Maximize2, Minimize2, NotebookPen, Orbit, X, type LucideIcon } from "lucide-react";

import { FULL } from "@/components/panel/add-pictures";
import { ArtifactsApp } from "@/components/panel/artifacts-app";
import { BagApp } from "@/components/panel/bag-app";
import { NotesApp } from "@/components/panel/notes-app";
import { PaintApp } from "@/components/panel/paint-app";
import { PicturesApp } from "@/components/panel/pictures-app";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import type { Picture } from "@/lib/pictures";
import { isWide, usePanelStore, type AppId } from "@/stores/panel-store";
import { useWorkspaceStore } from "@/stores/workspace-store";

const APPS: Record<AppId, { name: string; note: string; icon: LucideIcon }> = {
  artifacts: { name: "Artifacts", note: "Small apps Tara makes for you", icon: Blocks },
  bag: { name: "Bag", note: "Your credit and what you saved", icon: Backpack },
  pictures: { name: "Pictures", note: "Upload and ask about them", icon: Images },
  paint: { name: "Paint", note: "Draw, or mark up a photo", icon: Brush },
  notes: { name: "Notes", note: "Jot things down", icon: NotebookPen },
};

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

/** Orbit, the panel beside the chat: apps in tabs, and what they make goes into the message. */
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
  const [dragging, setDragging] = useState(false);
  const wide = layout.width >= MAX;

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

  return <aside aria-label="Orbit" style={{ "--panel-w": `${layout.width}%` } as CSSProperties} className={`fixed inset-0 z-50 flex min-h-0 w-full flex-col bg-background pt-[env(safe-area-inset-top)] lg:relative lg:z-auto lg:w-[var(--panel-w)] lg:shrink-0 lg:overflow-hidden lg:border-border lg:pt-0 ${layout.side === "left" ? "lg:order-first lg:border-r" : "lg:border-l"}`}>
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
    <div className="flex h-14 shrink-0 items-center gap-1 border-b border-border px-2">
      <Button type="button" size="icon-sm" variant={active ? "ghost" : "secondary"} aria-label="All apps" title="All apps" aria-pressed={!active} onClick={home}><LayoutGrid aria-hidden="true" /></Button>
      <ScrollArea orientation="horizontal" className="flex-1">
        <div className="flex w-max items-center gap-1">
          {tabs.map((app) => {
            const { name, icon: Icon } = APPS[app];
            return <div key={app} className={`flex shrink-0 items-center gap-1 rounded-md px-1.5 py-1 text-[13px] ${active === app ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground"}`}>
              <button type="button" aria-current={active === app ? "page" : undefined} onClick={() => launch(app)} className="flex items-center gap-1.5 outline-none focus-visible:underline"><Icon className="size-3.5" aria-hidden="true" />{name}{app === "artifacts" && unseen ? <span className="size-1.5 rounded-full bg-accent" role="status" aria-label="Something new" /> : null}</button>
              <button type="button" aria-label={`Close ${name}`} onClick={() => closeTab(app)} className="rounded p-0.5 hover:bg-background"><X className="size-3.5" aria-hidden="true" /></button>
            </div>;
          })}
        </div>
      </ScrollArea>
      <Button type="button" size="icon-xs" variant="ghost" className="hidden lg:inline-flex" aria-label={wide ? "Make Orbit smaller" : "Make Orbit wider"} title={wide ? "Smaller" : "Wider"} onClick={() => setLayout({ ...layout, width: wide ? NORMAL : MAX })}>{wide ? <Minimize2 className="size-4" aria-hidden="true" /> : <Maximize2 className="size-4" aria-hidden="true" />}</Button>
      <Button type="button" size="icon-xs" variant="ghost" className="hidden lg:inline-flex" aria-label={layout.side === "right" ? "Move Orbit to the left" : "Move Orbit to the right"} title="Move to the other side" onClick={() => setLayout({ ...layout, side: layout.side === "right" ? "left" : "right" })}><ArrowLeftRight className="size-4" aria-hidden="true" /></Button>
      <Button type="button" size="icon-xs" variant="ghost" aria-label="Close Orbit" title="Close Orbit" onClick={() => setOpen(false, isWide())}><X className="size-4" aria-hidden="true" /></Button>
    </div>
    {active ? null : <ScrollArea className="flex-1">
      <div className="space-y-4 p-4">
        <div>
          <h2 className="flex items-center gap-2 text-sm font-medium"><Orbit className="size-4 text-accent" aria-hidden="true" />Orbit</h2>
          <p className="mt-1 text-xs text-muted-foreground">Your apps, circling the chat.</p>
        </div>
        <ul className="grid grid-cols-2 gap-3">
          {(Object.keys(APPS) as AppId[]).map((app) => {
            const { name, note, icon: Icon } = APPS[app];
            return <li key={app}>
              <button type="button" onClick={() => launch(app)} className="flex h-full w-full flex-col items-start gap-2 rounded-xl border border-border bg-card p-4 text-left outline-none transition-colors hover:border-accent/60 focus-visible:ring-2 focus-visible:ring-ring">
                <span className="grid size-10 place-items-center rounded-lg bg-accent/15 text-foreground"><Icon className="size-5" aria-hidden="true" /></span>
                <span className="text-sm font-medium">{name}</span>
                <span className="text-xs text-muted-foreground">{note}</span>
              </button>
            </li>;
          })}
        </ul>
        {guest ? <p className="text-xs text-muted-foreground">Pictures, Paint and Notes are free to use: what you make stays in this browser until you sign in and send it. Artifacts and Bag need an account.</p> : null}
      </div>
    </ScrollArea>}
    {/* Open apps stay alive behind the one shown, so switching loses nothing. */}
    {tabs.map((app) => <div key={app} className={active === app ? "flex min-h-0 flex-1 flex-col" : "hidden"}>
      {app === "paint" ? <PaintApp onAdd={add} />
        : app === "pictures" ? <PicturesApp onAdd={add} />
        : app === "notes" ? <NotesApp onText={(text) => { onText(text); show(); }} />
        : app === "bag" ? <BagApp />
        : <ArtifactsApp onText={(text) => { onText(text); show(); }} />}
    </div>)}
  </aside>;
}
