"use client";

import Link from "next/link";
import { ChevronRight, MessageSquarePlus } from "lucide-react";

import { SidebarMark } from "@/components/brand/sidebar-mark";
import { Button } from "@/components/ui/button";
import { SidebarContent, SidebarFooter, SidebarHeader, SidebarMenu, SidebarMenuButton, SidebarMenuItem, useSidebar } from "@/components/ui/sidebar";
import { SearchDialog } from "@/components/workspace/search-dialog";
import { SessionList } from "@/components/workspace/session-list";
import { useWorkspaceStore } from "@/stores/workspace-store";
import { ScrollArea } from "@/components/ui/scroll-area";

export function WorkspaceSidebar({ pathname, activeId, showNewChat, onDeleted }: {
  pathname: string;
  activeId?: string;
  showNewChat: boolean;
  onDeleted: (id: string) => void;
}) {
  const sidebar = useSidebar();
  const viewer = useWorkspaceStore((state) => state.viewer);
  const startNewChat = useWorkspaceStore((state) => state.startNewChat);
  const signedIn = viewer.status === "user";
  const name = (viewer.status === "user" && viewer.user.name.trim()) || "Account";
  /** Switching pages keeps the desktop sidebar open; only the mobile sheet gets out of the way. */
  const navigate = () => sidebar.setOpenMobile(false);

  return <>
    <SidebarHeader className="h-12 shrink-0 flex-row items-center justify-start gap-2 px-4 py-0">
      <Button type="button" variant="ghost" size="icon-sm" className="group/mark h-8 w-auto min-w-8 rounded-lg px-1.5" aria-label="Close sidebar" title="Close sidebar" onClick={() => { sidebar.setOpen(false); sidebar.setOpenMobile(false); }}>
        <SidebarMark />
      </Button>
      <div className="ml-auto flex items-center gap-1">
        {signedIn ? <SearchDialog onNavigate={navigate} /> : null}
        {showNewChat ? <Button nativeButton={false} render={<Link href="/chat" onClick={() => { startNewChat(); navigate(); }} />} variant="ghost" size="sm" title="New session (Ctrl/Cmd+Shift+O)" className="h-9 gap-2 rounded-lg px-3 text-[15px]">
          <MessageSquarePlus /><span>New</span>
        </Button> : null}
      </div>
    </SidebarHeader>
    <SidebarContent className="gap-0 px-3 py-2">
      <nav aria-label="Sessions" className="flex min-h-0 flex-1 flex-col">
        <ScrollArea className="-mr-3 flex-1" viewportProps={{ className: "overscroll-contain pr-3" }}>
          {signedIn ? <SessionList activeId={activeId} onNavigate={navigate} onDeleted={onDeleted} /> : null}
        </ScrollArea>
      </nav>
    </SidebarContent>
    {signedIn ? <SidebarFooter className="px-3 py-1.5">
      <SidebarMenu>
        <SidebarMenuItem><SidebarMenuButton className="h-10 gap-2 rounded-lg px-3 py-1 sm:h-9" aria-label={`${name} profile`} render={<Link href="/settings" onClick={navigate} />} isActive={pathname.startsWith("/settings")} tooltip={name}>
          <span className="grid size-6 shrink-0 place-items-center rounded-full bg-accent/15 text-xs font-semibold text-foreground" aria-hidden="true">{name.charAt(0).toLocaleUpperCase()}</span>
          <span className="min-w-0 flex-1 truncate text-left text-sm font-medium">{name}</span>
          <ChevronRight className="ml-auto size-4 text-muted-foreground" aria-hidden="true" />
        </SidebarMenuButton></SidebarMenuItem>
      </SidebarMenu>
    </SidebarFooter> : null}
  </>;
}
