"use client";

import { useEffect, useLayoutEffect, type ReactNode } from "react";

import { AnnouncementBar } from "@/components/chat/announcement-bar";
import { OrbitPlaceholder } from "@/components/panel/orbit-placeholder";
import { RightPanel } from "@/components/panel/right-panel";
import { isWide, usePanelStore } from "@/stores/panel-store";

/**
 * The chat and Orbit beside it, shared by `/chat` and every `/chat/{id}`. Orbit lives here, not in the page, so
 * moving between sessions keeps its open apps alive (a drawing, a shell, a note being written) instead of
 * building them again; only the view each session had open changes.
 */
export function ChatFrame({ children }: { children: ReactNode }) {
  const ready = usePanelStore((state) => state.ready);
  const init = usePanelStore((state) => state.init);
  const say = usePanelStore((state) => state.say);
  useLayoutEffect(() => init(isWide()), [init]);
  // After first paint so the boot gate above only stills the reload frame.
  useEffect(() => { document.documentElement.setAttribute("data-booted", ""); }, []);
  return <div className="relative flex min-h-0 flex-1 overflow-hidden">
    <div className="flex min-w-0 flex-1 flex-col overflow-hidden"><AnnouncementBar />{children}</div>
    {ready ? <RightPanel onText={say} /> : <OrbitPlaceholder />}
  </div>;
}
