"use client";

import type { ArtifactSummary } from "@tara/sdk";
import Link from "next/link";
import { useEffect, useState } from "react";

import { SignedIn } from "@/components/account/signed-in";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { errorText } from "@/lib/api";
import { artifactsClient } from "@/lib/artifacts/client";
import { coreApi, dollars, type Balance } from "@/lib/core";
import { usePanelStore } from "@/stores/panel-store";

/** What is yours: credit and saved artifacts. */
export function BagApp() {
  return <SignedIn>{() => <Contents />}</SignedIn>;
}

function Contents() {
  const changed = usePanelStore((state) => state.changed);
  const active = usePanelStore((state) => state.active);
  const showArtifact = usePanelStore((state) => state.showArtifact);
  const [balance, setBalance] = useState<Balance>();
  const [artifacts, setArtifacts] = useState<ArtifactSummary[]>();
  const [problem, setProblem] = useState<string | null>(null);
  const looking = active === "bag";

  // Read again each time the Bag is looked at: chatting spends credit.
  useEffect(() => {
    if (!looking) return;
    let stale = false;
    Promise.all([coreApi().wallet(), artifactsClient.list()]).then(
      ([wallet, list]) => { if (!stale) { setBalance(wallet); setArtifacts(list); setProblem(null); } },
      (failure) => { if (!stale) setProblem(errorText(failure)); },
    );
    return () => { stale = true; };
  }, [looking, changed]);

  return <ScrollArea className="flex-1">
    <div className="space-y-5 p-4">
      {problem ? <p role="alert" className="text-sm text-destructive">{problem}</p> : null}
      <section aria-label="Credit" className="space-y-2">
        <h2 className="text-sm font-medium">Credit</h2>
        <dl className="grid grid-cols-2 gap-3">
          {([["Free this week", balance?.free], ["Paid", balance?.paid]] as const).map(([name, units]) => <div key={name} className="rounded-xl border border-border bg-card p-3">
            <dt className="text-xs text-muted-foreground">{name}</dt>
            <dd className="mt-1 text-lg font-medium tabular-nums">{units === undefined ? "—" : dollars(units)}</dd>
          </div>)}
        </dl>
        <Button variant="link" size="xs" className="px-0" nativeButton={false} render={<Link href="/settings/usage" />}>Usage in Settings</Button>
      </section>
      <section aria-label="Saved artifacts" className="space-y-2">
        <h2 className="text-sm font-medium">Saved artifacts</h2>
        {artifacts?.length === 0 ? <p className="text-sm text-muted-foreground">Nothing saved yet.</p> : null}
        <ul className="space-y-2">
          {artifacts?.map((artifact) => <li key={artifact.id}>
            <button type="button" onClick={() => showArtifact(artifact.id)} className="w-full truncate rounded-xl border border-border bg-card p-3 text-left text-sm font-medium outline-none transition-colors hover:border-accent/60 focus-visible:ring-2 focus-visible:ring-ring">{artifact.title}</button>
          </li>)}
        </ul>
      </section>
    </div>
  </ScrollArea>;
}
