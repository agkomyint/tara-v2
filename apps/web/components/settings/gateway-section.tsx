"use client";

/** Which gateway Tara's chat sends model calls to: Tara Gateway (billed from your credit), or another
 * OpenAI-compatible one with your own key (it bills you; Tara charges nothing for those tokens). */
import { useEffect, useState, type FormEvent } from "react";

import { SectionHeading } from "@/components/settings/section-heading";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { authorization, failure } from "@/lib/core";

type Preset = { id: string; name: string; baseUrl: string };
type Choice = { preset: string; base_url: string | null; model: string | null; presets: Preset[] };

async function send(init: RequestInit = {}) {
  const headers = { ...(await authorization()), ...(init.body ? { "content-type": "application/json" } : {}) };
  const response = await fetch("/v1/chat-gateway", { ...init, headers });
  if (!response.ok) throw await failure(response);
  return (await response.json()) as Choice;
}

export function GatewaySection() {
  const [choice, setChoice] = useState<Choice>();
  const [editing, setEditing] = useState(false);
  const [preset, setPreset] = useState("openai");
  const [baseUrl, setBaseUrl] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [model, setModel] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  useEffect(() => {
    send().then(setChoice, (problem: Error) => setError(problem.message));
  }, []);

  const run = async (work: () => Promise<Choice>) => {
    setBusy(true);
    setError(undefined);
    try {
      setChoice(await work());
      setEditing(false);
      setApiKey("");
    } catch (problem) {
      setError((problem as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const save = (event: FormEvent) => {
    event.preventDefault();
    void run(() => send({ method: "PUT", body: JSON.stringify({ preset, baseUrl: preset === "custom" ? baseUrl : null, apiKey, model }) }));
  };

  const current = choice?.preset === "tara" ? "Tara Gateway" : choice?.presets.find((item) => item.id === choice.preset)?.name ?? choice?.base_url;

  return <section aria-label="Chat model source" className="space-y-4">
    <SectionHeading title="Chat model source" description="Where this chat's model calls go. Tara Gateway bills your credit; another gateway bills there. Your Gateway API keys below call Tara Gateway directly." />
    {choice ? <div className="flex items-start justify-between gap-4 rounded-xl border border-border p-4">
      <div className="min-w-0">
        <p className="text-sm font-medium">{current}</p>
        <p className="mt-1 text-sm text-muted-foreground">
          {choice.preset === "tara" ? "Model calls go to the Tara Gateway, billed from your credit. Pick any model in the chat. Your models keys call the same gateway directly." : `Model ${choice.model}. That gateway bills you; Tara charges nothing for these tokens. Tools still use your credit.`}
        </p>
      </div>
      <div className="flex shrink-0 gap-2">
        {choice.preset !== "tara" ? <Button variant="outline" disabled={busy} onClick={() => void run(() => send({ method: "DELETE" }))}>Back to Tara</Button> : null}
        {!editing ? <Button variant="outline" onClick={() => setEditing(true)}>{choice.preset === "tara" ? "Use another" : "Change"}</Button> : null}
      </div>
    </div> : null}
    {editing && choice ? <form onSubmit={save} className="space-y-2 rounded-xl border border-border p-4">
      <select aria-label="Gateway" value={preset} onChange={(event) => setPreset(event.target.value)} className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm">
        {choice.presets.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        <option value="custom">Other (OpenAI-compatible)</option>
      </select>
      {preset === "custom" ? <Input aria-label="Base URL" placeholder="https://example.com/v1" value={baseUrl} onChange={(event) => setBaseUrl(event.target.value)} /> : null}
      <Input aria-label="API key" type="password" autoComplete="off" placeholder="That gateway's API key" value={apiKey} onChange={(event) => setApiKey(event.target.value)} />
      <Input aria-label="Model" placeholder="Model name there, such as gpt-5" value={model} onChange={(event) => setModel(event.target.value)} />
      <div className="flex gap-2">
        <Button type="submit" variant="accent" disabled={busy || !apiKey.trim() || !model.trim() || (preset === "custom" && !baseUrl.trim())}>Save</Button>
        <Button type="button" variant="ghost" onClick={() => setEditing(false)}>Cancel</Button>
      </div>
    </form> : null}
    {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
  </section>;
}
