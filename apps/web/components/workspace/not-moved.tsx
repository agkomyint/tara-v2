"use client";

import Link from "next/link";

import { Button } from "@/components/ui/button";
import { WorkspacePage } from "@/components/workspace/workspace-page";

/** An honest stand-in for a screen that has not been rebuilt in v2. */
export function NotMoved({ title, path }: { title: string; path: string }) {
  return <WorkspacePage title={title}>
    <div className="mx-auto mt-4 w-full max-w-4xl space-y-4 px-4 sm:px-6">
      <p className="text-sm text-muted-foreground">Not moved to v2 yet. It still works in the current TaraSpace.</p>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" nativeButton={false} render={<a href={`https://www.taraspace.space${path}`} />}>Open in TaraSpace</Button>
        {path === "/calendar" ? <Button variant="accent" nativeButton={false} render={<Link href="/calendar/booking" />}>Booking</Button> : null}
      </div>
    </div>
  </WorkspacePage>;
}
