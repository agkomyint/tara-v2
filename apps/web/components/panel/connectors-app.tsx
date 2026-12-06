"use client";

/** Connectors: the person signs in to GitHub or Vercel once (or pastes a token), and Tara can use them in chat.
 * The core keeps the tokens; this screen only lists, starts a sign-in, takes a token and disconnects. Raw for now. */
import { useCallback, useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { authorization, failure } from "@/lib/core";

type Connector = {
  id: string;
  name: string;
  description: string;
  connected: boolean;
  how: "oauth" | "token" | null;
  since: string | null;
  canSignIn: boolean;
  paste: string | null;
};

async function send(path: string, init: RequestInit = {}) {
  const headers = { ...(await authorization()), ...(init.body ? { "content-type": "application/json" } : {}) };
  const response = await fetch(path, { ...init, headers });
  if (!response.ok) throw await failure(response);
  return response.json();
}

export function ConnectorsApp() {
  const [list, setList] = useState<Connector[]>();
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();

  const load = useCallback(() => {
    send("/v1/connectors").then((body: { connectors: Connector[] }) => setList(body.connectors), (problem: Error) => setError(problem.message));
  }, []);

  useEffect(() => {
    let stale = false;
    send("/v1/connectors").then(
      (body: { connectors: Connector[] }) => { if (!stale) setList(body.connectors); },
      (problem: Error) => { if (!stale) setError(problem.message); },
    );
    // Back from a service's sign-in page.
    const query = new URLSearchParams(window.location.search);
    const outcome = query.get("connect");
    if (outcome) {
      // The address is the browser's, read once after the first render (never on the server).
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setNotice(outcome === "ok" ? "Connected." : "The sign-in did not finish. Try again.");
      query.delete("connect");
      query.delete("connector");
      const rest = query.toString();
      window.history.replaceState(null, "", window.location.pathname + (rest ? `?${rest}` : ""));
    }
    return () => { stale = true; };
  }, []);

  return <ScrollArea className="min-h-0 flex-1">
    <div className="space-y-4 p-4">
      <p className="text-sm text-muted-foreground">Connect a service and Tara can read it and, when you say yes, act in it for you.</p>
      {notice ? <p className="text-sm">{notice}</p> : null}
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
      {!list && !error ? <p className="text-sm text-muted-foreground">Loading…</p> : null}
      <ul className="space-y-3">
        {list?.map((connector) => <ConnectorRow key={connector.id} connector={connector} onChange={load} onError={setError} />)}
      </ul>
    </div>
  </ScrollArea>;
}

function ConnectorRow({ connector, onChange, onError }: { connector: Connector; onChange: () => void; onError: (message: string) => void }) {
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);

  const run = async (work: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await work();
      onChange();
    } catch (problem) {
      onError((problem as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const signIn = () => run(async () => {
    const { url } = await send(`/v1/connectors/${connector.id}/connect`, {
      method: "POST",
      body: JSON.stringify({ returnTo: window.location.pathname + window.location.search }),
    }) as { url: string };
    window.location.assign(url);
  });

  return <li className="space-y-3 rounded-xl border border-border bg-card p-3">
    <div className="flex items-start justify-between gap-3">
      <div>
        <p className="text-sm font-medium">{connector.name}</p>
        <p className="text-xs text-muted-foreground">{connector.description}</p>
        {connector.connected
          ? <p className="mt-1 text-xs text-muted-foreground">Connected {connector.how === "token" ? "with a token" : "by signing in"}</p>
          : null}
      </div>
      {connector.connected
        ? <Button variant="outline" size="sm" disabled={busy} onClick={() => run(() => send(`/v1/connectors/${connector.id}`, { method: "DELETE" }))}>Disconnect</Button>
        : connector.canSignIn ? <Button variant="accent" size="sm" disabled={busy} onClick={signIn}>Connect</Button> : null}
    </div>
    {!connector.connected && connector.paste
      ? <form
        className="flex gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          run(async () => {
            await send(`/v1/connectors/${connector.id}/token`, { method: "POST", body: JSON.stringify({ token }) });
            setToken("");
          });
        }}
      >
        <Input type="password" autoComplete="off" value={token} onChange={(event) => setToken(event.target.value)} placeholder={connector.paste} />
        <Button type="submit" variant="outline" size="sm" disabled={busy || !token.trim()}>Save</Button>
      </form>
      : null}
    {!connector.connected && !connector.canSignIn && !connector.paste
      ? <p className="text-xs text-muted-foreground">Not set up on this server yet.</p>
      : null}
  </li>;
}
