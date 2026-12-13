"use client";

import { ChevronRight, Pause, Play, SkipBack, SkipForward, ZoomIn, ZoomOut } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import { ScrollArea } from "@tara/ui/ui/scroll-area";
import type { Picture, TraceStep } from "@/lib/argus/client";
import { cn } from "@/lib/utils";

/** The Studio of ARGUS in Orbit: the bottom timeline, the Observatory and the monitor wall. All of it is drawn from what the core stored. */

const MODES = [["simple", "Simple"], ["steps", "Steps"], ["everything", "Everything"]] as const;
type Mode = (typeof MODES)[number][0];
const SPEEDS = [0.5, 1, 2, 4] as const;
const clock = (t: number) => new Date(t).toISOString().slice(11, 19);
const took = (ms: number) => (ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${ms} ms`);
const label = "font-mono text-[10px] uppercase tracking-wider text-muted-foreground";

type Item = { id: string; name: string; t: number; done: number; state: Picture["status"]; steps: TraceStep[] };

/** A picture is a dot on the timeline from when it came in to when its last step ended. */
function items(pictures: Picture[], steps: TraceStep[]): Item[] {
  return pictures.map((picture) => {
    const mine = steps.filter((step) => step.upload === picture.id);
    const t = Date.parse(picture.createdAt);
    const done = mine.reduce((end, step) => Math.max(end, step.atMs + step.ms), t);
    return { id: picture.id, name: picture.name, t, done, state: picture.status, steps: mine };
  }).sort((a, b) => a.t - b.t);
}

/**
 * The timeline along the bottom of the project: one dot for each picture (hollow while it waits, filled once read, a cross
 * if it failed), and in Steps and Everything the model and code steps behind it. Play replays the work; click a dot to follow it.
 */
export function StudioTimeline({ pictures, steps, selected, onSelect }: { pictures: Picture[]; steps: TraceStep[]; selected: string | null; onSelect: (id: string | null) => void }) {
  const list = useMemo(() => items(pictures, steps), [pictures, steps]);
  const [mode, setMode] = useState<Mode>("simple");
  const [zoom, setZoom] = useState(1);
  const [speed, setSpeed] = useState<(typeof SPEEDS)[number]>(1);
  const [playing, setPlaying] = useState(false);
  const [now, setNow] = useState<number | null>(null);
  const start = list.length ? Math.min(...list.map((i) => i.t)) : 0;
  const end = Math.max(start + 1000, ...list.map((i) => i.done));
  const span = end - start;
  const at = Math.min(end, now ?? end);
  const latest = useRef({ at, span, speed, end });
  useEffect(() => { latest.current = { at, span, speed, end }; });

  useEffect(() => {
    if (!playing) return;
    let frame = 0;
    let last = performance.now();
    const tick = (time: number) => {
      const { span: whole, speed: rate, end: stop } = latest.current;
      // The whole replay takes twenty seconds at 1x.
      const next = latest.current.at + ((time - last) * whole * rate) / 20000;
      last = time;
      if (next >= stop) { setNow(stop); setPlaying(false); return; }
      latest.current.at = next;
      setNow(next);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing]);

  const marks = useMemo(() => [...new Set(list.flatMap((i) => [i.t, i.done]))].sort((a, b) => a - b), [list]);
  const jump = (direction: 1 | -1) => {
    const found = direction === 1 ? marks.find((m) => m > at + 1) : marks.findLast((m) => m < at - 1);
    setNow(found ?? (direction === 1 ? end : start));
  };
  const play = () => { if (!playing && at >= end) setNow(start); setPlaying(!playing); };
  const x = (t: number) => ((t - start) / span) * 100 * zoom;
  const all = list.flatMap((i) => i.steps);
  const rows: [string, TraceStep[], string][] = [
    ["Model", all.filter((s) => s.kind === "model" && s.ok), "rotate-45 size-2 bg-primary"],
    ["Code", all.filter((s) => s.kind === "code" && s.ok), "size-1.5 bg-foreground/70"],
    ["Failed", all.filter((s) => !s.ok), "size-2 bg-destructive"],
  ];

  return <section aria-label="Timeline" className="shrink-0 border-t border-border bg-card">
    <div className="flex min-h-10 flex-wrap items-center gap-1 px-2 py-1 @md:min-h-9">
      <button type="button" className={tool} onClick={() => jump(-1)} aria-label="Previous event"><SkipBack className="size-3.5" /></button>
      <button type="button" onClick={play} aria-label={playing ? "Pause" : "Play"} className="grid size-10 place-items-center bg-primary text-primary-foreground hover:bg-primary/85 @md:size-7">
        {playing ? <Pause className="size-3.5" /> : <Play className="size-3.5" />}
      </button>
      <button type="button" className={tool} onClick={() => jump(1)} aria-label="Next event"><SkipForward className="size-3.5" /></button>
      <span className="w-16 font-mono text-[11px] tabular-nums" suppressHydrationWarning>{list.length ? clock(at) : "—"}</span>
      <div role="radiogroup" aria-label="How much to show" className="flex border border-border">
        {MODES.map(([value, text]) => <button key={value} type="button" role="radio" aria-checked={mode === value} onClick={() => setMode(value)}
          className={cn("h-10 px-2 text-[11px] @md:h-6", mode === value ? "bg-primary/15 text-foreground" : "text-muted-foreground hover:text-foreground")}>{text}</button>)}
      </div>
      <span className="min-w-0 flex-1" />
      <button type="button" className={tool} onClick={() => setZoom((z) => Math.max(1, z / 1.6))} disabled={zoom <= 1} aria-label="Zoom out"><ZoomOut className="size-3.5" /></button>
      <button type="button" className={tool} onClick={() => setZoom((z) => Math.min(16, z * 1.6))} aria-label="Zoom in"><ZoomIn className="size-3.5" /></button>
      <select value={speed} onChange={(event) => setSpeed(Number(event.target.value) as (typeof SPEEDS)[number])} aria-label="Speed" className="h-10 border border-border bg-background px-1 font-mono text-[11px] @md:h-6">
        {SPEEDS.map((s) => <option key={s} value={s}>{s}×</option>)}
      </select>
    </div>
    {list.length === 0 ? <p className="border-t border-border px-3 py-3 text-center text-xs text-muted-foreground">Pictures show here as soon as you add them.</p> : <div className="max-h-48 overflow-hidden border-t border-border">
      <ScrollArea className="max-h-48">
        <div className="relative overflow-x-auto" style={{ scrollbarWidth: "thin" }}>
          <div className="relative min-w-full" style={{ width: `${zoom * 100}%` }}>
            <div className="relative h-6 border-b border-border/60" aria-hidden="true">
              <span className="absolute inset-y-0 left-0 pl-1 font-mono text-[9px] leading-6 text-muted-foreground">{clock(start)}</span>
              <span className="absolute inset-y-0 right-0 pr-1 font-mono text-[9px] leading-6 text-muted-foreground">{clock(end)}</span>
            </div>
            <input type="range" min={start} max={end} step={Math.max(1, span / 1000)} value={at} aria-label="Seek" onChange={(event) => { setPlaying(false); setNow(Number(event.target.value)); }}
              className="absolute inset-x-0 top-0 z-10 h-6 w-full cursor-pointer opacity-0" />
            {mode !== "everything" ? <Track name="Pictures" count={`${list.filter((i) => i.done <= at && i.state === "done").length}/${list.length}`}>
              {list.map((item) => {
                const look = at < item.t ? "future" : item.state === "failed" ? "failed" : item.state === "done" && at >= item.done ? "done" : "waiting";
                return <button key={item.id} type="button" onClick={() => onSelect(selected === item.id ? null : item.id)} aria-label={`${item.name}, ${item.state}`} title={`${item.name} · ${clock(item.t)} UTC`}
                  className={cn("absolute top-1/2 grid size-5 -translate-x-1/2 -translate-y-1/2 place-items-center", selected === item.id && "outline outline-2 outline-offset-1 outline-primary")} style={{ left: `${x(item.t)}%` }}>
                  {look === "failed" ? <span className="font-mono text-[11px] font-bold leading-none text-destructive">✕</span>
                    : <span className={cn("size-2 rounded-full border", look === "done" ? "border-primary bg-primary" : look === "waiting" ? "border-primary" : "border-muted-foreground/40")} />}
                </button>;
              })}
            </Track> : null}
            {mode === "steps" ? <>
              <Track name="◆ Model read" sub>{all.filter((s) => s.kind !== "code").map((s) => <Dot key={s.id} step={s} left={x(s.atMs)} at={at} cls={cn("size-2 rotate-45", s.ok ? "bg-primary" : "bg-destructive")} dim={!!selected && s.upload !== selected} />)}</Track>
              <Track name="■ Code checked" sub>{all.filter((s) => s.kind === "code").map((s) => <Dot key={s.id} step={s} left={x(s.atMs)} at={at} cls={cn("size-1.5", s.ok ? "bg-foreground/70" : "bg-destructive")} dim={!!selected && s.upload !== selected} />)}</Track>
            </> : null}
            {mode === "everything" ? rows.map(([name, rowSteps, cls]) => <Track key={name} name={name} count={String(rowSteps.filter((s) => s.atMs <= at).length)} sub>
              {rowSteps.map((s) => <Dot key={s.id} step={s} left={x(s.atMs)} at={at} cls={cls} dim={!!selected && s.upload !== selected} />)}
            </Track>) : null}
            <span className="pointer-events-none absolute inset-y-0 left-0 w-px bg-foreground" style={{ transform: `translateX(${x(at)}%)`, left: 0 }} />
          </div>
        </div>
      </ScrollArea>
    </div>}
  </section>;
}

const tool = "grid size-10 place-items-center text-muted-foreground hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-40 @md:size-6";

function Track({ name, count, sub, children }: { name: string; count?: string; sub?: boolean; children: React.ReactNode }) {
  return <div className={cn("relative border-b border-border/50", sub ? "h-[18px]" : "h-[26px]")}>
    <span className={cn("absolute inset-y-0 left-0 z-10 flex items-center gap-1 bg-card/80 px-1.5 text-[10px] text-muted-foreground", sub && "font-mono text-[9px]")}>{name}{count ? <span className="font-mono text-[9px]">{count}</span> : null}</span>
    <span className="absolute inset-x-0 top-1/2 h-px bg-border/70" />
    {children}
  </div>;
}

function Dot({ step, left, at, cls, dim }: { step: TraceStep; left: number; at: number; cls: string; dim: boolean }) {
  return <span title={`${step.name}${step.model ? ` · ${step.model}` : ""} · ${took(step.ms)}${step.wrote ? ` · kept ${step.wrote}` : ""}${step.error ? ` · ${step.error}` : ""}`}
    className={cn("absolute top-1/2 -translate-x-1/2 -translate-y-1/2", cls, step.atMs > at && "opacity-30", dim && "opacity-20")} style={{ left: `${left}%` }} />;
}

/**
 * The Observatory: everything ARGUS did for this project, newest first. Each model call shows the model, its time and
 * tokens; each code step shows how many observations it kept. Nothing the AI does is hidden.
 */
export function Observatory({ steps, selected }: { steps: TraceStep[]; selected: string | null }) {
  const [filter, setFilter] = useState<"all" | TraceStep["kind"] | "failed">("all");
  const [open, setOpen] = useState<string | null>(null);
  const count = (f: typeof filter) => (f === "all" ? steps.length : f === "failed" ? steps.filter((s) => !s.ok).length : steps.filter((s) => s.kind === f).length);
  const shown = steps.filter((s) => (filter === "all" || (filter === "failed" ? !s.ok : s.kind === filter)) && (!selected || s.upload === selected));
  const models = [...new Set(steps.flatMap((s) => (s.model ? [s.model] : [])))];
  const tin = steps.reduce((n, s) => n + (s.tokensIn ?? 0), 0);
  const tout = steps.reduce((n, s) => n + (s.tokensOut ?? 0), 0);
  const wrote = steps.reduce((n, s) => n + s.wrote, 0);

  return <div className="flex flex-col gap-3 text-sm">
    <dl className="grid grid-cols-2 gap-px border border-border bg-border @xl:grid-cols-4">
      {([["Model calls", String(count("model")), models.join(", ") || "none yet"], ["Tokens", `${tin.toLocaleString("en")} in`, `${tout.toLocaleString("en")} out`],
        ["Code steps", String(count("code")), "no model"], ["Observations kept", String(wrote), `${count("failed")} failed steps`]] as const).map(([k, v, sub]) => <div key={k} className="min-w-0 bg-background p-2.5">
        <dt className={label}>{k}</dt>
        <dd className="mt-1 font-mono text-base tabular-nums">{v}</dd>
        <dd className="truncate font-mono text-[11px] text-muted-foreground">{sub}</dd>
      </div>)}
    </dl>
    <div className="flex flex-wrap gap-1.5">
      {(["all", "model", "code", "failed"] as const).map((f) => <button key={f} type="button" aria-pressed={filter === f} onClick={() => setFilter(f)}
        className={cn("h-10 border px-2.5 font-mono text-[11px] uppercase tracking-wider @md:h-7", filter === f ? "border-foreground text-foreground" : "border-border text-muted-foreground hover:text-foreground")}>
        {f} <span className="tabular-nums opacity-70">{count(f)}</span>
      </button>)}
    </div>
    {shown.length === 0 ? <p className="border border-dashed border-border p-5 text-center text-muted-foreground">{steps.length ? "Nothing matches." : "Nothing has run yet. Every model call and code step for this project shows up here."}</p>
      : <ol className="border border-border">
        {shown.map((s) => <li key={s.id} className="border-b border-border last:border-b-0">
          <button type="button" aria-expanded={open === s.id} onClick={() => setOpen(open === s.id ? null : s.id)} className="grid min-h-10 w-full grid-cols-[auto_auto_minmax(0,1fr)_auto] items-center gap-x-2 px-2.5 py-1.5 text-left hover:bg-muted/40">
            <ChevronRight className={cn("size-3.5 text-muted-foreground transition-transform", open === s.id && "rotate-90")} />
            <span className="w-12 border border-border px-1 py-0.5 text-center font-mono text-[10px] uppercase tracking-wider">{s.kind}</span>
            <span className="min-w-0">
              <span className="block truncate font-mono text-xs">{s.name}{!s.ok ? <span className="ml-2 text-destructive">failed</span> : null}</span>
              <span className="block truncate text-[11px] text-muted-foreground">{[s.subject, s.model, s.wrote ? `kept ${s.wrote}` : null].filter(Boolean).join(" · ") || "—"}</span>
            </span>
            <span className="text-right font-mono text-[11px] tabular-nums text-muted-foreground">
              <span className="block" suppressHydrationWarning>{clock(s.atMs)}</span>
              <span className="block">{took(s.ms)}{s.tokensIn != null ? ` · ${s.tokensIn}→${s.tokensOut ?? 0} tok` : ""}</span>
            </span>
          </button>
          {open === s.id ? <div className="border-t border-border bg-card px-3 py-2 font-mono text-[11px] leading-relaxed">
            {s.error ? <p className="text-destructive">{s.error}</p> : <p className="text-muted-foreground">Finished in {took(s.ms)}.{s.wrote ? ` Kept ${s.wrote} observation${s.wrote === 1 ? "" : "s"}.` : ""}</p>}
          </div> : null}
        </li>)}
      </ol>}
    <p className="text-xs text-muted-foreground">Steps are times, counts and names only. Pictures and the model&apos;s words are never kept here.</p>
  </div>;
}
