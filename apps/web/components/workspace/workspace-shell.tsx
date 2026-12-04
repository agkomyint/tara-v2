"use client";

import { useEffect, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";

import { Sidebar, SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { WorkspaceSidebar } from "@/components/workspace/workspace-sidebar";
import { useViewer } from "@/hooks/use-viewer";
import { useWorkspaceStore } from "@/stores/workspace-store";

/** Rendered once by the workspace layout, so moving between pages never remounts or closes the sidebar. */
export function WorkspaceShell({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  useViewer();
  const startedChatId = useWorkspaceStore((state) => state.startedChatId);
  const setStartedChat = useWorkspaceStore((state) => state.setStartedChat);
  const startNewChat = useWorkspaceStore((state) => state.startNewChat);

  const onNewScreen = pathname === "/chat";
  const activeId = /^\/chat\/([^/]+)/.exec(pathname)?.[1] ?? (onNewScreen ? startedChatId ?? undefined : undefined);
  useEffect(() => {
    if (!onNewScreen && startedChatId) setStartedChat(null);
  }, [onNewScreen, startedChatId, setStartedChat]);

  // Ctrl/Cmd+Shift+O starts a new session from anywhere in the workspace.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || !event.shiftKey || event.key.toLowerCase() !== "o") return;
      event.preventDefault();
      startNewChat();
      if (window.location.pathname !== "/chat") router.push("/chat");
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [router, startNewChat]);

  return <SidebarProvider defaultOpen={false} className="h-dvh min-h-0 overflow-hidden bg-background text-foreground">
    <Sidebar variant="overlay" collapsible="offcanvas" className="z-50 border-r border-sidebar-border bg-sidebar shadow-xl">
      <WorkspaceSidebar
        pathname={pathname}
        activeId={activeId}
        showNewChat={!onNewScreen || Boolean(startedChatId)}
        onDeleted={(id) => { if (id === activeId) { startNewChat(); router.push("/chat"); } }}
      />
    </Sidebar>
    <SidebarInset className="min-h-0 min-w-0">
      {children}
    </SidebarInset>
  </SidebarProvider>;
}
