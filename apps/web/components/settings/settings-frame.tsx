"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Boxes, Gauge, KeyRound, MessagesSquare, Plug, SlidersHorizontal, UserRound } from "lucide-react";
import type { ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { WorkspacePage } from "@/components/workspace/workspace-page";
import { useViewer } from "@/hooks/use-viewer";

const sections = [
  { href: "/settings", label: "Account", icon: UserRound },
  { href: "/settings/models", label: "Models", icon: Boxes },
  { href: "/settings/usage", label: "Usage", icon: Gauge },
  { href: "/settings/api-keys", label: "API keys", icon: KeyRound },
  { href: "/settings/mcp", label: "Tara MCP", icon: Plug },
  { href: "/settings/appearance", label: "Appearance", icon: SlidersHorizontal },
  { href: "/settings/chat", label: "Chat thread", icon: MessagesSquare },
];

// On phones the columns stack and the page scrolls as one.
const STACKED = "max-sm:shrink-0 max-sm:overflow-visible";
const STACKED_VIEW = "max-sm:!overflow-visible max-sm:[mask-image:none]";

/** The section list (left, or on top on phones) around each settings page. Each column scrolls by itself. */
export function SettingsFrame({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const viewer = useViewer();

  const wide = pathname === "/settings/chat";

  // The columns sit in a centred block, but the content's scroll area reaches the window's edge.
  return <WorkspacePage title="Settings" fill>
    <div className={`flex h-full flex-col gap-6 max-sm:overflow-y-auto max-sm:px-4 sm:grid sm:grid-cols-[12rem_minmax(0,1fr)] sm:grid-rows-[minmax(0,1fr)] sm:gap-10 ${wide ? "sm:pl-[max(1.5rem,calc((100%-72rem)/2+1.5rem))]" : "sm:pl-[max(1.5rem,calc((100%-56rem)/2+1.5rem))]"}`}>
      <ScrollArea className={STACKED} viewportProps={{ className: STACKED_VIEW }}>
      <nav aria-label="Settings sections" className="grid grid-cols-2 content-start gap-1 pt-4 sm:flex sm:flex-col sm:pb-6">
        {sections.map(({ href, label, icon: Icon }) => <Link
          key={href}
          href={href}
          aria-current={pathname === href ? "page" : undefined}
          className={`flex h-11 items-center gap-2.5 rounded-lg px-3 text-[15px] focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none motion-safe:transition-colors ${pathname === href ? "bg-muted font-medium text-foreground" : "text-muted-foreground hover:bg-muted/60 hover:text-foreground"}`}
        >
          <Icon className="size-4" aria-hidden="true" />{label}
        </Link>)}
      </nav>
      </ScrollArea>
      {/* Keyed so that each section opens at its top. */}
      <ScrollArea key={pathname} className={STACKED} viewportProps={{ className: STACKED_VIEW }}>
      <div className={`min-w-0 pb-10 sm:pt-4 sm:pr-6 ${wide ? "sm:max-w-[56rem]" : "sm:max-w-[40rem]"}`}>
        {viewer.status === "user" ? children : null}
        {viewer.status === "guest" ? <div className="space-y-3">
          <p className="text-sm text-muted-foreground">Sign in to see your settings.</p>
          <Button variant="accent" nativeButton={false} render={<Link href="/login" />}>Sign in</Button>
        </div> : null}
        {viewer.status === "error" ? <p role="alert" className="text-sm text-destructive">{viewer.message}</p> : null}
      </div>
      </ScrollArea>
    </div>
  </WorkspacePage>;
}
