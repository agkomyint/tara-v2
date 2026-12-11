"use client";

import Link from "next/link";
import { useEffect, useState, useSyncExternalStore, type FormEvent } from "react";

import { SectionHeading } from "@/components/settings/section-heading";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { errorText } from "@/lib/api";
import { coreApi, type ApiKey } from "@/lib/core";

const subscribe = () => () => {};

export type ApiKeyKind = "taraspace" | "gateway" | "platform" | "models";

const normalize = (kind?: string) => {
  if (kind === "platform") return "taraspace";
  if (kind === "models") return "gateway";
  return kind ?? "gateway";
};

const GATEWAY_SCOPES = [
  "gateway.models.list",
  "gateway.chat.create",
  "gateway.embeddings.create",
  "gateway.rerank.create",
  "gateway.images.create",
  "gateway.speech.create",
  "gateway.search.query",
] as const;

const ORBIT_SCOPES = [
  "orbits.notes.list",
  "orbits.notes.create",
  "orbits.notes.read",
  "orbits.notes.update",
  "orbits.calendar.events.list",
  "orbits.calendar.events.create",
  "orbits.calendar.events.update",
  "orbits.calendar.events.answer",
  "orbits.calendar.tasks.list",
  "orbits.calendar.tasks.create",
  "orbits.calendar.tasks.update",
  "orbits.reviews.search",
  "orbits.reviews.read",
  "orbits.reviews.mine",
  "orbits.reviews.create",
  "orbits.reviews.update",
  "orbits.reviews.report",
  "orbits.leaderboard.read",
  "orbits.messages.list",
  "orbits.messages.read",
  "orbits.messages.send",
  "orbits.messages.update",
  "orbits.messages.report",
  "orbits.artifacts.list",
  "orbits.artifacts.read",
  "orbits.artifacts.revert",
  "orbits.artifacts.update",
  "orbits.spaces",
  "orbits.live",
  "orbits.markets",
  "orbits.gather.queue",
  "orbits.gather.meetings",
  "orbits.gather.opens",
  "orbits.gather.join",
  "orbits.code.list",
  "orbits.code.read",
  "orbits.code.create",
  "orbits.code.open",
  "orbits.code.write",
  "orbits.code.close",
] as const;

/// Apps that spend credit: a Gateway key reaches them only when one of these is ticked, even with no other scopes.
const PAID_SCOPES = [
  "orbits.sandboxes",
  "orbits.apps.code",
  "orbits.apps.servers",
  "orbits.apps.storage",
  "orbits.apps.databases",
  "orbits.apps.runners",
  "orbits.apps.email",
] as const;

export function ApiKeysSection({ kind = "gateway" }: { kind?: ApiKeyKind }) {
  const want = normalize(kind);
  const isTaraspace = want === "taraspace";
  const [keys, setKeys] = useState<ApiKey[]>();
  const [name, setName] = useState("");
  const [scopes, setScopes] = useState<string[]>([]);
  const [created, setCreated] = useState<{ name: string; key: string }>();
  const [copied, setCopied] = useState(false);
  const [revoking, setRevoking] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const baseUrl = useSyncExternalStore(subscribe, () => `${window.location.origin}/v1`, () => "/v1");
  const gatewayBaseUrl = useSyncExternalStore(subscribe, () => `${window.location.origin}/gateway/v1`, () => "/gateway/v1");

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
      setCreated(await coreApi().addKey(name, want as "gateway" | "taraspace", isTaraspace ? scopes.filter((s) => s === "taraspace.keys.gateway") : scopes));
      setCopied(false);
      setName("");
      setScopes([]);
    });
  };

  const toggleScope = (scope: string) =>
    setScopes((now) => (now.includes(scope) ? now.filter((s) => s !== scope) : [...now, scope]));

  const visible = (keys ?? []).filter((key) => !key.locked && normalize(key.kind) === want);

  return <section aria-label={isTaraspace ? "Taraspace API" : "TaraGateway API keys"} className="space-y-5">
    {isTaraspace ? <>
      <SectionHeading title="Taraspace API" description="The whole of Taraspace from the CLI, a server or another platform. Keys spend your credit." />
      <p className="text-sm text-muted-foreground">Taraspace base URL (ends in <code>/v1</code>): <code className="break-all text-foreground">{baseUrl}</code></p>
      <p className="text-sm text-muted-foreground">
        Taraspace keys act as you everywhere: chat with Tara, every Orbit app and the gateway. Making or revoking keys, your vault of secrets and the chat gateway setting still need you signed in, and a key cannot approve Tara making keys or using a secret. Never share the secret.
      </p>
    </> : <>
      <SectionHeading title="TaraGateway API keys" description="Data-plane: call models, tools and Orbits from your own code. Keys spend your credit." />
      <p className="text-sm text-muted-foreground">Gateway base URL (ends in <code>/gateway/v1</code>): <code className="break-all text-foreground">{gatewayBaseUrl}</code></p>
      <p className="text-sm text-muted-foreground">
        Gateway keys call the models (<code>/gateway/v1/models</code>, chat completions, embeddings, images, speech, search) and Orbit apps. They cannot chat with Tara, make keys or reach your secrets. With no scopes a key reaches the models and the free apps; paid apps (Code, sandboxes, servers, storage, databases, runners, email) need their scope ticked. <code>/v1/*</code> also works for OpenAI-compatible clients. Chat models that can think take <code>reasoning_effort</code>. Which levels each one takes is on its card in <Link href="/settings/models" className="underline underline-offset-4">Models</Link>, and in <code>efforts</code> from <code>GET /gateway/v1/models</code>.
      </p>
    </>}
    <form onSubmit={create} className="flex flex-col gap-2">
      <div className="flex flex-col gap-2 sm:flex-row">
        <Input aria-label="Key name" placeholder="Key name, such as my laptop" value={name} maxLength={100} onChange={(event) => setName(event.target.value)} />
        <Button type="submit" variant="accent" disabled={busy || !name.trim()}>Create {isTaraspace ? "taraspace" : "gateway"} key</Button>
      </div>
      {isTaraspace ? <label className="flex items-start gap-2 text-sm text-muted-foreground">
        <input type="checkbox" className="mt-1" checked={scopes.includes("taraspace.keys.gateway")} onChange={() => toggleScope("taraspace.keys.gateway")} />
        <span>May make Gateway keys (<code>taraspace.keys.gateway</code>). It sees and revokes only the keys it made, they never outlive it, and revoking it revokes them.</span>
      </label> : null}
      {!isTaraspace ? <fieldset className="space-y-1">
        <legend className="text-sm text-muted-foreground">Scopes. None ticked: models and free apps. Tick any and the key reaches only what is ticked.</legend>
        <p className="text-xs font-medium text-muted-foreground">Gateway</p>
        <div className="flex flex-wrap gap-2">
          {GATEWAY_SCOPES.map((scope) => <label key={scope} className="flex items-center gap-1.5 rounded-md border border-border px-2 py-1 text-xs">
            <input type="checkbox" checked={scopes.includes(scope)} onChange={() => toggleScope(scope)} />
            {scope}
          </label>)}
        </div>
        <p className="text-xs font-medium text-muted-foreground">Orbit apps</p>
        <div className="flex flex-wrap gap-2">
          {ORBIT_SCOPES.map((scope) => <label key={scope} className="flex items-center gap-1.5 rounded-md border border-border px-2 py-1 text-xs">
            <input type="checkbox" checked={scopes.includes(scope)} onChange={() => toggleScope(scope)} />
            {scope}
          </label>)}
        </div>
        <p className="text-xs font-medium text-muted-foreground">Paid apps (only when ticked)</p>
        <div className="flex flex-wrap gap-2">
          {PAID_SCOPES.map((scope) => <label key={scope} className="flex items-center gap-1.5 rounded-md border border-border px-2 py-1 text-xs">
            <input type="checkbox" checked={scopes.includes(scope)} onChange={() => toggleScope(scope)} />
            {scope}
          </label>)}
        </div>
      </fieldset> : null}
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
    {visible.length ? <ul className="divide-y divide-border rounded-xl border border-border">
      {visible.map((key) => <li key={key.id} className="flex items-center justify-between gap-4 p-4">
        <div className="min-w-0">
          <p className="truncate text-sm font-medium">{key.name}</p>
          <p className="mt-1 text-sm text-muted-foreground">{`${key.prefix}… · created ${key.created_at.slice(0, 10)}`}</p>
          {key.scopes?.length ? <p className="mt-1 text-xs text-muted-foreground">{key.scopes.join(", ")}</p> : <p className="mt-1 text-xs text-muted-foreground">Full access</p>}
        </div>
        {revoking === key.id ? <div className="flex shrink-0 gap-2">
          <Button variant="destructive" disabled={busy} onClick={() => void run(() => coreApi().revokeKey(key.id))}>Revoke now</Button>
          <Button variant="ghost" onClick={() => setRevoking(undefined)}>Keep</Button>
        </div> : <Button variant="outline" onClick={() => setRevoking(key.id)}>Revoke</Button>}
      </li>)}
    </ul> : null}
    {keys && !visible.length ? <p className="text-sm text-muted-foreground">No {isTaraspace ? "taraspace" : "gateway"} keys yet.</p> : null}
  </section>;
}
