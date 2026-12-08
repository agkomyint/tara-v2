"use client";

/** A running project's web page, in a frame. The address comes from the core (`/v1/sandboxes/{id}/ports/{port}`) and is
 * on the machine provider's own domain, so the page cannot reach Taraspace's cookies or API. Anyone holding the
 * address can open it while the machine runs. */
import { useCallback, useEffect, useState } from "react";
import { ExternalLink, RefreshCw } from "lucide-react";
import { createTaraSandboxes } from "@tara/sdk";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { errorText } from "@/lib/api";
import { authorization } from "@/lib/core";
import { safeHttpUrl } from "@/lib/safe-url";

const sandboxes = createTaraSandboxes({
  baseUrl: "",
  token: () => authorization().then(({ authorization }) => authorization.slice("Bearer ".length)),
});

export const DEFAULT_PORT = 3000;

/** A port number the person typed, or undefined when it cannot be one. */
export function portOf(text: string): number | undefined {
  if (!/^\d{2,5}$/.test(text.trim())) return undefined;
  const port = Number(text);
  return port >= 1024 && port <= 65535 ? port : undefined;
}

export function CodePreview({ sandboxId, reloadKey, onAsk, port: first }: { sandboxId: string; /** Goes up when a file was saved. */ reloadKey: number; onAsk: (text: string) => void; port?: number }) {
  const [text, setText] = useState(String(first ?? DEFAULT_PORT));
  const [url, setUrl] = useState<string>();
  const [error, setError] = useState<string>();
  const [round, setRound] = useState(0);
  const port = portOf(text);

  const find = useCallback(async (wanted: number) => {
    setError(undefined);
    try {
      const found = safeHttpUrl(await sandboxes.preview(sandboxId, wanted));
      if (!found) throw new Error("The machine gave no web address for this port.");
      setUrl(found);
    } catch (problem) {
      setUrl(undefined);
      setError(errorText(problem));
    }
  }, [sandboxId]);

  useEffect(() => {
    // Looking the address up is reading from outside React, so it may set state when it answers.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (port) void find(port);
  }, [port, find]);
  // A saved file reloads the page after a moment, once the dev server has seen it.
  useEffect(() => {
    if (!reloadKey) return;
    const timer = setTimeout(() => setRound((value) => value + 1), 800);
    return () => clearTimeout(timer);
  }, [reloadKey]);

  return <div className="flex min-h-0 flex-1 flex-col">
    <div className="flex items-center gap-2 border-b border-border px-2 py-1.5">
      <label className="flex items-center gap-1.5 text-xs text-muted-foreground">Port
        <Input value={text} onChange={(event) => setText(event.target.value)} inputMode="numeric" aria-invalid={!port} className="h-8 w-20" />
      </label>
      <Button size="sm" variant="ghost" aria-label="Reload the page" onClick={() => setRound(round + 1)}><RefreshCw /></Button>
      {url ? <Button size="sm" variant="ghost" nativeButton={false} aria-label="Open in a new tab" render={<a href={url} target="_blank" rel="noreferrer noopener" />}><ExternalLink /></Button> : null}
      <p className="min-w-0 flex-1 truncate text-right text-xs text-muted-foreground">Public while the machine runs</p>
    </div>
    {!port ? <p role="alert" className="p-3 text-sm text-destructive">Use a port from 1024 to 65535.</p> : null}
    {error ? <p role="alert" className="p-3 text-sm text-destructive">{error}</p> : null}
    {url
      ? <iframe key={`${url}:${round}`} title="Project preview" src={url} sandbox="allow-scripts allow-forms allow-popups allow-modals allow-same-origin" referrerPolicy="no-referrer" className="min-h-0 w-full flex-1 border-0 bg-white" />
      : null}
    {url ? null : <div className="space-y-2 p-3 text-sm text-muted-foreground">
      <p>Nothing to show yet. A page appears here once a server is running on this port.</p>
      <Button size="sm" variant="accent" onClick={() => onAsk(`Start the dev server for this project on port ${port ?? DEFAULT_PORT}, listening on 0.0.0.0, and check the preview works.`)}>Ask Tara to start it</Button>
    </div>}
  </div>;
}
