"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";

import { SectionHeading } from "@/components/settings/section-heading";
import { Button } from "@/components/ui/button";
import { api, errorText } from "@/lib/api";
import { useWorkspaceStore } from "@/stores/workspace-store";
import { stopLinux } from "@/lib/orbit/linux";
import { usePanelStore } from "@/stores/panel-store";

export function AccountSection() {
  const viewer = useWorkspaceStore((state) => state.viewer);
  const [leaving, setLeaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const signOut = async () => {
    setLeaving(true);
    setError(null);
    try {
      await api.auth.signOut();
      usePanelStore.getState().reset();
      stopLinux();
      // A full load, not a router push, drops everything this tab remembers about the person.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.assign("/");
    } catch (problem) {
      setError(errorText(problem));
      setLeaving(false);
    }
  };

  if (viewer.status !== "user") return null;
  const { user } = viewer;

  return <section aria-label="Account settings" className="space-y-5">
    <SectionHeading title="Account" description="Your sign-in details." />
    <div className="flex items-center gap-3">
      <span className="grid size-12 shrink-0 place-items-center rounded-full bg-accent/15 text-lg font-semibold text-foreground" aria-hidden="true">{(user.name || user.email).charAt(0).toLocaleUpperCase()}</span>
      <div className="min-w-0"><p className="truncate font-medium">{user.name}</p><p className="truncate text-sm text-muted-foreground">{user.email}</p></div>
    </div>
    <Row title="Booking page" note="Let people pick a free time with you.">
      <Button variant="outline" nativeButton={false} render={<Link href="/calendar/booking" />}>Set up</Button>
    </Row>
    <Row title="Sign in another device" note="Enter the code shown by the command line or desktop app.">
      <Button variant="outline" nativeButton={false} render={<Link href="/device" />}>Enter code</Button>
    </Row>
    <Row title="Sign out" note="End your Tara session on this device.">
      <Button variant="outline" disabled={leaving} onClick={() => void signOut()}>Sign out</Button>
    </Row>
    {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
    <p className="text-sm text-muted-foreground">Profile details, addresses and connectors are not moved to v2 yet.</p>
  </section>;
}

function Row({ title, note, children }: { title: string; note: string; children: ReactNode }) {
  return <div className="flex flex-col gap-3 border-t border-border pt-5 sm:flex-row sm:items-center sm:justify-between">
    <div><p className="text-sm font-medium">{title}</p><p className="mt-1 text-sm text-muted-foreground">{note}</p></div>
    {children}
  </div>;
}
