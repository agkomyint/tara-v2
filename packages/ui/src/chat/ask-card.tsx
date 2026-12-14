"use client";

import { useState } from "react";
import type { ChatAsk, ChatReply } from "@tara/sdk";

import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { ScrollArea } from "../ui/scroll-area";

const outcome = { answered: "You answered", allowed: "You allowed it", denied: "You did not allow it", missed: "Not answered, so nothing was done" };
/** Calls Tara makes in the browser tab the message came from (the web runs them), and what each is called. */
const BROWSER_TOOLS: Record<string, string | undefined> = { local_gpu: "graphics card", local_ai: "on-device AI", local_js: "JavaScript" };

/** What a browser call was given, in words: its prompt or code, not its JSON. */
function said(input: unknown): string | null {
  if (!input || typeof input !== "object") return null;
  const fields = input as Record<string, unknown>;
  const text = fields.prompt ?? fields.code;
  return typeof text === "string" ? text : null;
}

/** A call Tara made in this browser: it needs no yes, so it shows what was asked and what came back. */
function BrowserCall({ ask, title }: { ask: Extract<ChatAsk, { kind: "device" }>; title: string }) {
  const asked = said(ask.arguments);
  return <section aria-label={title} className="space-y-2 rounded-xl border border-border bg-card px-4 py-3 text-sm">
    <p className="font-medium">{title}{ask.state === "open" ? <span className="font-normal text-muted-foreground">: running…</span> : ask.state === "missed" ? <span className="font-normal text-muted-foreground">: {outcome.missed}</span> : null}</p>
    {asked ? <p className="line-clamp-3 break-words whitespace-pre-wrap text-muted-foreground">{asked}</p> : null}
    {ask.result !== undefined
      ? <ScrollArea className="max-h-60 rounded-lg bg-muted/50">
        <pre className={`p-3 text-xs break-words whitespace-pre-wrap ${ask.ok === false ? "text-destructive" : ""}`}>{ask.result}{ask.cut ? "\n…" : ""}</pre>
      </ScrollArea>
      : null}
    <details className="text-xs text-muted-foreground">
      <summary className="cursor-pointer select-none">Arguments</summary>
      <pre className="mt-1 break-words whitespace-pre-wrap">{JSON.stringify(ask.arguments, null, 2)}</pre>
    </details>
  </section>;
}

/** A question from Tara, or an action waiting for a yes. */
export function AskCard({ ask, onReply }: { ask: ChatAsk; onReply: (reply: ChatReply) => Promise<void> }) {
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const reply = (value: ChatReply) => {
    setSending(true);
    void onReply(value).finally(() => setSending(false));
  };
  const title = ask.kind === "question" ? ask.question : ask.kind === "device" ? `${BROWSER_TOOLS[ask.tool] ? "In this browser" : "On your computer"}: ${BROWSER_TOOLS[ask.tool] ?? ask.tool.replace("local_", "").replaceAll("_", " ")}` : `Tara wants to run ${ask.tool.replace("__", ".")}`;

  if (ask.kind === "device" && BROWSER_TOOLS[ask.tool]) return <BrowserCall ask={ask} title={title} />;

  // Once decided, an approval or question shrinks to one line; the full arguments stay one click away.
  if (ask.kind !== "device" && ask.state !== "open") {
    return <details aria-label={title} className="rounded-xl border border-border bg-card px-3 py-2 text-sm text-muted-foreground">
      <summary className="cursor-pointer break-words select-none">
        <span className="font-medium text-foreground">{ask.kind === "question" ? ask.question : ask.tool.replace("__", ".")}</span>
        {` · ${outcome[ask.state]}${ask.answer ? `: ${ask.answer}` : ""}`}
      </summary>
      {ask.kind !== "question" ? <ScrollArea className="mt-2 max-h-60 rounded-lg bg-muted/50"><pre className="p-3 text-xs break-words whitespace-pre-wrap">{JSON.stringify(ask.arguments, null, 2)}</pre></ScrollArea> : null}
    </details>;
  }

  return <section aria-label={title} className="space-y-3 rounded-xl border border-border bg-card px-4 py-3 text-sm">
    <p className="font-medium break-words whitespace-pre-wrap">{title}</p>
    {/* All of it, so nobody says yes to what they cannot see. */}
    {ask.kind !== "question" ? <ScrollArea className="max-h-60 rounded-lg bg-muted/50"><pre className="p-3 text-xs break-words whitespace-pre-wrap">{JSON.stringify(ask.arguments, null, 2)}</pre></ScrollArea> : null}
    {ask.kind === "device"
      ? <p className="text-muted-foreground">{BROWSER_TOOLS[ask.tool]
        ? (ask.state === "open" ? "Running in the browser tab this was sent from." : ask.state === "missed" ? outcome.missed : "Done in the browser.")
        : (ask.state === "open" ? "Waiting for the terminal where you ran tara local." : ask.state === "missed" ? outcome.missed : "Done in the terminal.")}</p>
      : ask.state !== "open"
      ? <p className="text-muted-foreground">{outcome[ask.state]}{ask.answer ? `: ${ask.answer}` : ""}</p>
      : ask.kind === "approval"
        ? <div className="flex gap-2">
          <Button type="button" size="sm" disabled={sending} onClick={() => reply({ allow: true })}>Allow</Button>
          <Button type="button" size="sm" variant="outline" disabled={sending} onClick={() => reply({ allow: false })}>Don’t allow</Button>
        </div>
        : <div className="space-y-2">
          {ask.options.length ? <div className="flex flex-wrap gap-2">
            {ask.options.map((option, at) => <Button key={at} type="button" size="sm" variant="outline" disabled={sending} className="h-auto min-h-7 py-1 whitespace-normal" onClick={() => reply({ text: option })}>{option}</Button>)}
          </div> : null}
          <form className="flex gap-2" onSubmit={(event) => { event.preventDefault(); if (text.trim()) reply({ text: text.trim() }); }}>
            <Input value={text} onChange={(event) => setText(event.target.value)} maxLength={4000} aria-label="Your answer" placeholder="Your answer" />
            <Button type="submit" size="sm" disabled={sending || !text.trim()}>Answer</Button>
          </form>
        </div>}
  </section>;
}
