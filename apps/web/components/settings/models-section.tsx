"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, useSyncExternalStore } from "react";
import type { ModelCard } from "@tara/sdk";

import { ModelTry } from "@/components/settings/model-try";
import { SectionHeading } from "@/components/settings/section-heading";
import { Button } from "@/components/ui/button";
import { errorText } from "@/lib/api";
import { effortNames } from "@/lib/chat/efforts";
import { example, KINDS, modelsClient, priceLine } from "@/lib/models";
import { useWorkspaceStore } from "@/stores/workspace-store";

const subscribe = () => () => {};

function Card({ model, base }: { model: ModelCard; base: string }) {
  const [open, setOpen] = useState<"try" | "api">();
  const [copied, setCopied] = useState(false);
  const router = useRouter();
  const setModel = useWorkspaceStore((state) => state.setModel);
  const toggle = (panel: "try" | "api") => setOpen((now) => (now === panel ? undefined : panel));
  const code = example(model, base);

  return <li className="space-y-3 rounded-xl border border-border bg-card p-4">
    <div>
      <p className="font-medium break-all">{model.id}</p>
      <p className="mt-1 text-sm text-muted-foreground">{model.owned_by} · {priceLine(model)}</p>
      {model.kind === "chat" ? <p className="mt-1 text-sm text-muted-foreground">
        {model.efforts?.length ? `Thinking levels: ${effortNames(model.efforts)}` : "No thinking switch"}
      </p> : null}
    </div>
    <div className="flex gap-2">
      {model.kind === "chat"
        ? <Button variant="outline" onClick={() => { setModel(model.id); router.push("/chat"); }}>Use in chat</Button>
        : <Button variant="outline" aria-expanded={open === "try"} onClick={() => toggle("try")}>Try</Button>}
      <Button variant="ghost" aria-expanded={open === "api"} onClick={() => toggle("api")}>API</Button>
    </div>
    {open === "try" ? <ModelTry model={model} /> : null}
    {open === "api" ? <div className="space-y-2">
      <pre className="overflow-x-auto rounded-lg bg-muted p-3 text-xs"><code>{code}</code></pre>
      {model.kind === "chat" ? <p className="text-xs text-muted-foreground">
        {model.efforts?.length
          ? <>Set <code>reasoning_effort</code> to one of: {model.efforts.map((level) => <code key={level} className="mr-1">{level}</code>)}. These are the levels Tara has checked; another value may be changed to the nearest one or left out.</>
          : <>This model has no thinking switch: <code>reasoning_effort</code> is not passed to it.</>}
      </p> : null}
      <Button variant="ghost" onClick={() => void navigator.clipboard.writeText(code).then(() => setCopied(true), () => {})}>{copied ? "Copied" : "Copy"}</Button>
    </div> : null}
  </li>;
}

export function ModelsSection() {
  const [models, setModels] = useState<ModelCard[]>();
  const [error, setError] = useState<string>();
  const base = useSyncExternalStore(subscribe, () => `${window.location.origin}/v1`, () => "/v1");

  useEffect(() => {
    modelsClient.list().then(setModels, (problem) => setError(errorText(problem)));
  }, []);

  return <section aria-label="Models" className="space-y-6">
    <SectionHeading title="Models" description="Everything Tara can run. Each use is paid from your credit." />
    <p className="text-sm text-muted-foreground">
      To call them from your own code, make an <Link href="/settings/api-keys" className="underline underline-offset-4">API key</Link>. Keys spend paid credit only.
    </p>
    {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
    {!models && !error ? <p className="text-sm text-muted-foreground">Loading…</p> : null}
    {models && !models.length ? <p className="text-sm text-muted-foreground">No model is available right now.</p> : null}
    {KINDS.map(({ kind, title }) => {
      const list = models?.filter((model) => model.kind === kind) ?? [];
      if (!list.length) return null;
      return <section key={kind} aria-label={title} className="space-y-3">
        <h3 className="text-sm font-medium text-muted-foreground">{title}</h3>
        <ul className="space-y-3">{list.map((model) => <Card key={model.id} model={model} base={base} />)}</ul>
      </section>;
    })}
  </section>;
}
