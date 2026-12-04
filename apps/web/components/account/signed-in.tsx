"use client";

import type { User } from "@tara/sdk";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import type { ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { useViewer } from "@/hooks/use-viewer";

/** Shows `children` to a signed-in person, and a sign-in button to everyone else. The API checks again on every call. */
export function SignedIn({ children }: { children: (user: User) => ReactNode }) {
  const viewer = useViewer();
  const path = usePathname();
  const query = useSearchParams().toString();

  if (viewer.status === "error") return <p role="alert" className="text-sm text-destructive">{viewer.message}</p>;
  if (viewer.status === "loading") return <p className="text-sm text-muted-foreground">Loading…</p>;
  if (viewer.status === "user") return <>{children(viewer.user)}</>;
  const back = query ? `${path}?${query}` : path;
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">Sign in to continue.</p>
      <Button variant="accent" nativeButton={false} render={<Link href={`/login?next=${encodeURIComponent(back)}`} />}>Sign in</Button>
    </div>
  );
}
