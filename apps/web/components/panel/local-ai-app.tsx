"use client";

import { ArrowUp, Cpu, Eraser, Square, Trash2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";

import { AppBar } from "@/components/panel/app-bar";
import { Button } from "@tara/ui/ui/button";
import { ScrollArea } from "@tara/ui/ui/scroll-area";
import { forget, inspect, isSaved, load, MODEL, modelBytes, reply, unsupported, type Message, type Text } from "@/lib/taraference/local";

type Phase = "idle" | "downloading" | "loading" | "ready" | "failed";

const mb = (bytes: number) => `${Math.round(bytes / 1_000_000).toLocaleString()} MB`;

/** On-device AI: a small model running on this device's GPU through taraference. Nothing is sent to a server. */
export function LocalAiApp({ bar }: { bar: HTMLElement | null }) {
  const [phase, setPhase] = useState<Phase>("idle");
  const [progress, setProgress] = useState(0);
  const [failed, setFailed] = useState("");
  const [saved, setSaved] = useState(false);
  const [adapter, setAdapter] = useState("");
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState("");
  const [writing, setWriting] = useState("");
  const [busy, setBusy] = useState(false);
  const [speed, setSpeed] = useState("");
  const text = useRef<Text | null>(null);
  const stop = useRef(false);
  const abort = useRef<AbortController | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const blocked = unsupported();

  useEffect(() => { isSaved().then(setSaved, () => setSaved(false)); }, []);
  // The model holds GPU memory: give it back when the app closes.
  useEffect(() => () => { abort.current?.abort(); stop.current = true; text.current?.free(); text.current = null; }, []);
  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [messages, writing]);

  const start = useCallback(async () => {
    setFailed("");
    setProgress(0);
    setPhase("downloading");
    const controller = new AbortController();
    abort.current = controller;
    try {
      const bytes = await modelBytes(setProgress, controller.signal);
      setSaved(true);
      setPhase("loading");
      const about = await inspect(bytes);
      if (!about.webgpu) throw new Error(`This model (${about.architecture ?? "unknown"}) cannot run in the browser.`);
      const loaded = await load(bytes);
      text.current = loaded;
      setAdapter((JSON.parse(loaded.info()) as { adapter?: string }).adapter ?? "");
      setPhase("ready");
    } catch (error) {
      if (controller.signal.aborted) { setPhase("idle"); return; }
      setFailed(error instanceof Error ? error.message : String(error));
      setPhase("failed");
    } finally {
      abort.current = null;
    }
  }, []);

  const send = useCallback(async () => {
    const said = draft.trim();
    if (!said || busy || !text.current) return;
    const next: Message[] = [...messages, { role: "user", content: said }];
    setMessages(next);
    setDraft("");
    setBusy(true);
    setWriting("");
    stop.current = false;
    try {
      const done = await reply(text.current, next, setWriting, () => stop.current);
      setMessages([...next, { role: "assistant", content: done.reply || "…" }]);
      setSpeed(done.tokens > 1 ? `${done.tokens} tokens · ${done.perSecond.toFixed(1)} a second` : "");
    } catch (error) {
      setMessages(next);
      setFailed(error instanceof Error ? error.message : String(error));
    } finally {
      setWriting("");
      setBusy(false);
    }
  }, [busy, draft, messages]);

  const onKey = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void send();
    }
  };

  const clear = () => { setMessages([]); setSpeed(""); setFailed(""); };
  const removeModel = async () => {
    text.current?.free();
    text.current = null;
    await forget();
    setSaved(false);
    setMessages([]);
    setPhase("idle");
  };

  return <section aria-label="On-device AI" className="@container flex min-h-0 flex-1 flex-col">
    <AppBar
      slot={bar}
      crumbs={[{ label: "On-device AI" }]}
      menu={[
        { label: "New conversation", icon: Eraser, onSelect: clear, disabled: busy || messages.length === 0 },
        { label: "Remove the saved model", icon: Trash2, onSelect: () => void removeModel(), disabled: busy || !saved, separated: true },
      ]}
    />
    {phase !== "ready" ? <ScrollArea className="min-h-0 flex-1">
      <div className="mx-auto flex max-w-xl flex-col gap-4 p-4">
        <div className="flex items-center gap-3">
          <span className="flex size-10 items-center justify-center rounded-xl bg-muted"><Cpu aria-hidden="true" className="size-5" /></span>
          <div>
            <p className="text-sm font-semibold">A small AI that runs on this device</p>
            <p className="text-xs text-muted-foreground">{MODEL.name}, on your graphics card through WebGPU</p>
          </div>
        </div>
        <p className="text-sm text-muted-foreground">
          Nothing you type and nothing it writes goes to Tara or anyone else. Your browser downloads the model once
          from Hugging Face ({mb(MODEL.bytes)}) and keeps it, so the next time it starts at once and works offline.
          It is free, much smaller than Tara, and makes more mistakes.
        </p>
        {blocked ? <p className="text-sm text-destructive">{blocked}</p> : null}
        {failed ? <p className="text-sm text-destructive">{failed}</p> : null}
        {phase === "downloading" ? <div className="flex flex-col gap-2">
          <div className="h-2 overflow-hidden rounded-full bg-muted" role="progressbar" aria-label="Downloading the model" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress * 100)}>
            <div className="h-full bg-accent transition-[width]" style={{ width: `${progress * 100}%` }} />
          </div>
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>{saved ? "Reading the saved model…" : `Downloading ${mb(progress * MODEL.bytes)} of ${mb(MODEL.bytes)}`}</span>
            <Button type="button" variant="ghost" size="sm" onClick={() => abort.current?.abort()}>Cancel</Button>
          </div>
        </div>
        : phase === "loading" ? <p className="text-sm text-muted-foreground">Putting the model on your graphics card…</p>
        : <Button type="button" variant="accent" className="self-start" disabled={Boolean(blocked)} onClick={() => void start()}>
          {saved ? "Start" : `Download and start (${mb(MODEL.bytes)})`}
        </Button>}
        <p className="text-xs text-muted-foreground">
          Model: <a href={MODEL.page} target="_blank" rel="noreferrer" className="underline underline-offset-2">{MODEL.name}</a> by Qwen, {MODEL.licence}.
          Engine: taraference. Needs a browser with WebGPU (Chrome or Edge on a computer) and about 1.5 GB of free memory.
        </p>
      </div>
    </ScrollArea>
    : <>
      <ScrollArea className="min-h-0 flex-1">
        <div className="mx-auto flex max-w-2xl flex-col gap-3 p-4">
          {messages.length === 0 && !busy ? <p className="text-sm text-muted-foreground">Ready on {adapter || "your graphics card"}. Ask it anything; it stays on this device.</p> : null}
          {messages.map((message, i) => <Bubble key={i} message={message} />)}
          {busy ? <Bubble message={{ role: "assistant", content: writing || "…" }} /> : null}
          {failed ? <p className="text-sm text-destructive">{failed}</p> : null}
          {speed && !busy ? <p className="text-xs text-muted-foreground">{speed}</p> : null}
          <div ref={end} />
        </div>
      </ScrollArea>
      <form className="mx-auto flex w-full max-w-2xl items-end gap-2 border-t border-border p-3" onSubmit={(event) => { event.preventDefault(); void send(); }}>
        <textarea
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={onKey}
          rows={1}
          placeholder="Message the on-device AI"
          aria-label="Message"
          className="max-h-40 min-h-10 flex-1 resize-none rounded-xl border border-border bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
        {busy
          ? <Button type="button" variant="outline" size="icon" aria-label="Stop" title="Stop" onClick={() => { stop.current = true; }}><Square className="size-4" aria-hidden="true" /></Button>
          : <Button type="submit" variant="accent" size="icon" aria-label="Send" title="Send" disabled={!draft.trim()}><ArrowUp className="size-4" aria-hidden="true" /></Button>}
      </form>
    </>}
  </section>;
}

function Bubble({ message }: { message: Message }) {
  const mine = message.role === "user";
  return <div className={`flex ${mine ? "justify-end" : "justify-start"}`}>
    <p className={`max-w-[85%] whitespace-pre-wrap break-words rounded-2xl px-3 py-2 text-sm ${mine ? "bg-muted" : "bg-card border border-border"}`}>{message.content}</p>
  </div>;
}
