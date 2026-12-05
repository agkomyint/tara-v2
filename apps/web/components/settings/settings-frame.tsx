"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Boxes, Gauge, KeyRound, SlidersHorizontal, UserRound } from "lucide-react";
import type { ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { WorkspacePage } from "@/components/workspace/workspace-page";
import { useViewer } from "@/hooks/use-viewer";

const sections = [
  { href: "/settings", label: "Account", icon: UserRound },
  { href: "/settings/models", label: "Models", icon: Boxes },
  { href: "/settings/usage", label: "Usage", icon: Gauge },
  { href: "/settings/api-keys", label: "API keys", icon: KeyRound },
  { href: "/settings/appearance", label: "Appearance", icon: SlidersHorizontal },
];

/** The section list (left, or on top on phones) around each settings page. */
export function SettingsFrame({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const viewer = useViewer();

  return <WorkspacePage title="Settings">
    <div className="mx-auto grid w-full max-w-4xl gap-6 px-4 pt-4 pb-10 sm:grid-cols-[12rem_minmax(0,1fr)] sm:gap-10 sm:px-6">
      <nav aria-label="Settings sections" className="grid grid-cols-2 content-start gap-1 sm:flex sm:flex-col">
        {sections.map(({ href, label, icon: Icon }) => <Link
          key={href}
          href={href}
          aria-current={pathname === href ? "page" : undefined}
          className={`flex h-11 items-center gap-2.5 rounded-lg px-3 text-[15px] focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none motion-safe:transition-colors ${pathname === href ? "bg-muted font-medium text-foreground" : "text-muted-foreground hover:bg-muted/60 hover:text-foreground"}`}
        >
          <Icon className="size-4" aria-hidden="true" />{label}
        </Link>)}
      </nav>
      <div className="min-w-0">
        {viewer.status === "user" ? children : null}
        {viewer.status === "guest" ? <div className="space-y-3">
          <p className="text-sm text-muted-foreground">Sign in to see your settings.</p>
          <Button variant="accent" nativeButton={false} render={<Link href="/login" />}>Sign in</Button>
        </div> : null}
        {viewer.status === "error" ? <p role="alert" className="text-sm text-destructive">{viewer.message}</p> : null}
      </div>
    </div>
  </WorkspacePage>;
}
