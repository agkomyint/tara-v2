"use client";

import { useCallback, useEffect, useState } from "react";
import { Archive, Radio, RefreshCw } from "lucide-react";

import { AppBar } from "@/components/panel/app-bar";
import { Button } from "@tara/ui/ui/button";
import { Input } from "@tara/ui/ui/input";
import { ScrollArea } from "@tara/ui/ui/scroll-area";
import { errorText } from "@/lib/api";
import { liveClient, megabytes, minutes, type Stream, type Streams, type Visibility } from "@/lib/live/client";

/** Live in Orbit: make a stream, open its page to broadcast, watch members, replay recordings. */
export function LiveApp({ bar }: { bar: HTMLElement | null }) {
  const [data, setData] = useState<Streams>();
  const [title, setTitle] = useState("");
  const [visibility, setVisibility] = useState<Visibility>("members");
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => liveClient.list().then(setData, (error) => setProblem(errorText(error))), []);
  useEffect(() => { void load(); }, [load]);

  const make = async () => {
    setBusy(true); setProblem(null);
    try { const made = await liveClient.start(title, visibility, crypto.randomUUID()); window.open(made.path, "_blank"); setTitle(""); await load(); }
    catch (error) { setProblem(errorText(error)); } finally { setBusy(false); }
  };
  const archive = async (id: string) => {
    try { await liveClient.archive(id); await load(); } catch (error) { setProblem(errorText(error)); }
  };

  return <div className="flex min-h-0 flex-1 flex-col">
    <AppBar slot={bar} crumbs={[{ label: "Live" }]} menu={[{ label: "Refresh", icon: RefreshCw, onSelect: () => void load() }]} />
    <ScrollArea className="min-h-0 flex-1">
      <div className="flex flex-col gap-4 p-3">
        <form className="flex flex-wrap gap-2" onSubmit={(event) => { event.preventDefault(); void make(); }}>
          <Input className="min-w-40 flex-1" value={title} maxLength={80} placeholder="Title of your stream" aria-label="Title" onChange={(event) => setTitle(event.target.value)} />
          <select aria-label="Who can watch" className="h-10 rounded-md border bg-background px-2 text-sm" value={visibility} onChange={(event) => setVisibility(event.target.value as Visibility)}>
            <option value="members">Members can watch</option><option value="private">Only me</option>
          </select>
          <Button type="submit" variant="accent" className="min-h-10" disabled={busy || !title.trim()}><Radio /> New stream</Button>
        </form>
        {problem ? <p role="alert" className="text-sm text-destructive">{problem}</p> : null}
        {!data ? <p role="status" className="text-sm text-muted-foreground">Loading…</p> : <>
          <Section name="Live now" items={data.live} />
          <Section name="Yours" items={data.mine} onArchive={archive} />
          <Section name="Replays from members" items={data.replays} />
        </>}
      </div>
    </ScrollArea>
  </div>;
}

function Section({ name, items, onArchive }: { name: string; items: Stream[]; onArchive?: (id: string) => void }) {
  if (items.length === 0) return null;
  return <section className="flex flex-col gap-1">
    <h2 className="text-sm text-muted-foreground">{name}</h2>
    {items.map((item) => <div key={item.id} className="flex items-center gap-2 rounded-md border p-2">
      <a href={`/live/${item.id}`} target="_blank" rel="noreferrer" className="flex min-h-10 min-w-0 flex-1 flex-col justify-center">
        <span className="truncate">{item.title}</span>
        <span className="text-xs text-muted-foreground">{item.mine ? "You" : item.by} · {item.status}{item.status === "ready" ? ` · ${minutes(item.duration_ms)} · ${megabytes(item.size_bytes)}` : ""}</span>
      </a>
      {onArchive && ["ready", "failed"].includes(item.status) ? <Button variant="ghost" size="icon" className="size-10" aria-label="Archive" onClick={() => onArchive(item.id)}><Archive /></Button> : null}
    </div>)}
  </section>;
}
