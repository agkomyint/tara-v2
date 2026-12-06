"use client";

import Link from "next/link";

import { MeetRoom } from "@/components/meet/meet-room";
import { Button } from "@/components/ui/button";
import { useViewer } from "@/hooks/use-viewer";

/** A call's page. A shared link lands here, so a signed-out visitor is asked to sign in and brought back. */
export function CallScreen({ code }: { code: string }) {
  const viewer = useViewer();
  return <main className="h-dvh overflow-auto bg-background text-foreground">
    {viewer.status === "user" ? <MeetRoom code={code} name={viewer.user.name?.trim().split(/\s+/)[0] ?? ""} />
      : <div className="flex h-full flex-col items-center justify-center gap-4 px-4 text-center">
        {viewer.status === "loading" ? <p role="status" className="text-sm text-muted-foreground">Loading…</p> : null}
        {viewer.status === "error" ? <p role="alert" className="text-sm text-destructive">{viewer.message}</p> : null}
        {viewer.status === "guest" ? <>
          <h1 className="text-2xl">You are invited to a call</h1>
          <p className="text-sm text-muted-foreground">Sign in to join it.</p>
          <Button variant="accent" nativeButton={false} render={<Link href={`/login?next=${encodeURIComponent(`/meet/${code}`)}`} />}>Sign in</Button>
        </> : null}
      </div>}
  </main>;
}
