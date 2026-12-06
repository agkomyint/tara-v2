"use client";

import Link from "next/link";
import { useEffect, useState, useSyncExternalStore, type FormEvent } from "react";

import { SectionHeading } from "@/components/settings/section-heading";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { errorText } from "@/lib/api";
import { coreApi, type ApiKey } from "@/lib/core";

const subscribe = () => () => {};

export function ApiKeysSection() {
  const [keys, setKeys] = useState<ApiKey[]>();
  const [name, setName] = useState("");
  const [created, setCreated] = useState<{ name: string; key: string }>();
  const [copied, setCopied] = useState(false);
  const [revoking, setRevoking] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const baseUrl = useSyncExternalStore(subscribe, () => `${window.location.origin}/v1`, () => "/v1");

  useEffect(() => {
    coreApi().keys().then(setKeys, (problem) => setError(errorText(problem)));
  }, []);

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(undefined);
    try {
      await work();
      setKeys(await coreApi().keys());
    } catch (problem) {
      setError(errorText(problem));
    } finally {
      setBusy(false);
    }
  };

  const create = (event: FormEvent) => {
    event.preventDefault();
    void run(async () => {
      setCreated(await coreApi().addKey(name));
      setCopied(false);
      setName("");
    });
  };

  return <section aria-label="API keys" className="space-y-5">
    <SectionHeading title="API keys" description="Call Tara's models from your own code. Keys spend your credit." />
    <p className="text-sm text-muted-foreground">OpenAI-compatible base URL: <code className="break-all text-foreground">{baseUrl}</code></p>
    <p className="text-sm text-muted-foreground">
      Chat models that can think take <code>reasoning_effort</code>. Which levels each one takes is on its card in <Link href="/settings/models" className="underline underline-offset-4">Models</Link>, and in <code>efforts</code> from <code>GET /v1/models</code>.
    </p>
    <form onSubmit={create} className="flex flex-col gap-2 sm:flex-row">
      <Input aria-label="Key name" placeholder="Key name, such as my laptop" value={name} maxLength={100} onChange={(event) => setName(event.target.value)} />
      <Button type="submit" variant="accent" disabled={busy || !name.trim()}>Create key</Button>
    </form>
    {created ? <div role="status" className="space-y-2 rounded-xl border border-accent/50 p-4">
      <p className="text-sm font-medium">Copy the key for {created.name} now. It is not shown again.</p>
      <code className="block text-sm break-all">{created.key}</code>
      <div className="flex gap-2">
        <Button variant="outline" onClick={() => void navigator.clipboard.writeText(created.key).then(() => setCopied(true), () => setError("Could not copy. Select the key and copy it."))}>{copied ? "Copied" : "Copy"}</Button>
        <Button variant="ghost" onClick={() => setCreated(undefined)}>Done</Button>
      </div>
    </div> : null}
    {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
    {keys?.length ? <ul className="divide-y divide-border rounded-xl border border-border">
      {keys.map((key) => <li key={key.id} className="flex items-center justify-between gap-4 p-4">
        <div className="min-w-0">
          <p className="truncate text-sm font-medium">{key.name}</p>
          <p className="mt-1 text-sm text-muted-foreground">{key.locked ? "Used by Tara's own chat. Works only from Taraspace." : `${key.prefix}… · created ${key.created_at.slice(0, 10)}`}</p>
        </div>
        {key.locked ? <span className="shrink-0 text-sm text-muted-foreground">Built in</span> : revoking === key.id ? <div className="flex shrink-0 gap-2">
          <Button variant="destructive" disabled={busy} onClick={() => void run(() => coreApi().revokeKey(key.id))}>Revoke now</Button>
          <Button variant="ghost" onClick={() => setRevoking(undefined)}>Keep</Button>
        </div> : <Button variant="outline" onClick={() => setRevoking(key.id)}>Revoke</Button>}
      </li>)}
    </ul> : null}
    {keys && !keys.some((key) => !key.locked) ? <p className="text-sm text-muted-foreground">No keys yet.</p> : null}
  </section>;
}
