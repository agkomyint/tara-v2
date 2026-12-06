"use client";

/** A plain screen for any core app: its actions, a form per action built from its schema, and the answer.
 * Raw on purpose, so a core app shows in Orbit the day it exists; an app that needs more gets its own screen. */
import { useEffect, useState, type FormEvent } from "react";
import type { AppAction, TaraApp } from "@tara/sdk";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Textarea } from "@/components/ui/textarea";
import { errorText } from "@/lib/api";
import { appsClient } from "@/lib/orbit/apps-client";

type Field = { type?: string; enum?: string[]; description?: string; items?: { type?: string } };

export function ActionsApp({ app }: { app: string }) {
  const [info, setInfo] = useState<TaraApp>();
  const [error, setError] = useState<string>();
  const [chosen, setChosen] = useState<AppAction>();

  useEffect(() => {
    appsClient.describe(app).then(setInfo, (problem) => setError(errorText(problem)));
  }, [app]);

  return <ScrollArea className="min-h-0 flex-1">
    <div className="space-y-4 p-4">
      {info ? <p className="text-sm text-muted-foreground">{info.description}</p> : null}
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
      {!info && !error ? <p className="text-sm text-muted-foreground">Loading…</p> : null}
      {chosen
        ? <Run key={chosen.name} app={app} action={chosen} onBack={() => setChosen(undefined)} />
        : <ul className="space-y-2">
          {info?.actions.map((action) => <li key={action.name}>
            <button type="button" onClick={() => setChosen(action)} className="w-full rounded-xl border border-border bg-card p-3 text-left hover:bg-muted">
              <p className="text-sm font-medium">{action.name}{action.ask_first ? <span className="ml-2 text-xs text-muted-foreground">asks first</span> : null}</p>
              <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">{action.description}</p>
            </button>
          </li>)}
        </ul>}
    </div>
  </ScrollArea>;
}

function Run({ app, action, onBack }: { app: string; action: AppAction; onBack: () => void }) {
  const fields = Object.entries((action.input_schema.properties ?? {}) as Record<string, Field>);
  const required = new Set(action.input_schema.required ?? []);
  const [values, setValues] = useState<Record<string, string>>({});
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState<unknown>();
  const [error, setError] = useState<string>();

  const args = () => {
    const out: Record<string, unknown> = {};
    for (const [name, field] of fields) {
      const raw = values[name]?.trim() ?? "";
      if (!raw) continue;
      if (field.type === "number" || field.type === "integer") out[name] = Number(raw);
      else if (field.type === "boolean") out[name] = raw === "true";
      else if (field.type === "array" && field.items?.type === "string" && !raw.startsWith("[")) out[name] = raw.split(",").map((part) => part.trim()).filter(Boolean);
      else if (field.type === "array" || field.type === "object") out[name] = JSON.parse(raw);
      else out[name] = raw;
    }
    return out;
  };

  const go = async (yes: boolean) => {
    setBusy(true);
    setError(undefined);
    try {
      setAnswer((await appsClient.run(app, action.name, args(), { yes, key: crypto.randomUUID() })).result);
      setConfirming(false);
    } catch (problem) {
      setError(problem instanceof SyntaxError ? "A list or object field is not valid JSON" : errorText(problem));
    } finally {
      setBusy(false);
    }
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (action.ask_first && !confirming) setConfirming(true);
    else void go(action.ask_first);
  };

  return <div className="space-y-3">
    <Button variant="ghost" onClick={onBack}>← All actions</Button>
    <div>
      <p className="font-medium">{action.name}</p>
      <p className="mt-1 text-sm text-muted-foreground">{action.description}</p>
    </div>
    <form onSubmit={submit} className="space-y-3">
      {fields.map(([name, field]) => <label key={name} className="block space-y-1">
        <span className="text-sm font-medium">{name}{required.has(name) ? " *" : ""}</span>
        {field.description ? <span className="block text-xs text-muted-foreground">{field.description}</span> : null}
        {field.enum
          ? <select className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm" value={values[name] ?? ""} onChange={(event) => setValues({ ...values, [name]: event.target.value })}>
            <option value="">—</option>
            {field.enum.map((option) => <option key={option} value={option}>{option}</option>)}
          </select>
          : field.type === "boolean"
            ? <select className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm" value={values[name] ?? ""} onChange={(event) => setValues({ ...values, [name]: event.target.value })}>
              <option value="">—</option><option value="true">yes</option><option value="false">no</option>
            </select>
            : field.type === "object" || (field.type === "array" && field.items?.type !== "string") || /body|text|markdown|html|key/i.test(name)
              ? <Textarea rows={3} value={values[name] ?? ""} onChange={(event) => setValues({ ...values, [name]: event.target.value })} />
              : <Input type={field.type === "number" || field.type === "integer" ? "number" : "text"} value={values[name] ?? ""} onChange={(event) => setValues({ ...values, [name]: event.target.value })} />}
      </label>)}
      {confirming
        ? <div className="flex flex-wrap items-center gap-2 rounded-xl border border-accent/50 p-3">
          <p className="text-sm">This changes something or costs credit. Go ahead?</p>
          <Button type="submit" variant="accent" disabled={busy}>Yes, do it</Button>
          <Button type="button" variant="ghost" onClick={() => setConfirming(false)}>Cancel</Button>
        </div>
        : <Button type="submit" variant="accent" disabled={busy}>{busy ? "Running…" : "Run"}</Button>}
    </form>
    {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
    {answer !== undefined ? <pre className="overflow-x-auto rounded-lg bg-muted p-3 text-xs">{JSON.stringify(answer, null, 2)}</pre> : null}
  </div>;
}
