"use client";

import { useEffect, useRef, useState } from "react";
import { Archive, ArchiveRestore, ArrowLeft, Mic, Plus, RefreshCw, Send, Square } from "lucide-react";

import { AppBar } from "@/components/panel/app-bar";
import { useAct } from "@/components/panel/use-act";
import { Button } from "@tara/ui/ui/button";
import { Input } from "@tara/ui/ui/input";
import { ScrollArea } from "@tara/ui/ui/scroll-area";
import { errorText } from "@/lib/api";
import { interpreterClient, MAX_SOUND, PAIRS, wav, type Pair, type Piece, type Project, type ProjectSummary } from "@/lib/interpreter/client";
import { usePanelStore } from "@/stores/panel-store";

type Bar = { bar: HTMLElement | null };

const RATE = 16000;
/** 16 kHz, 16 bit, mono: what fits in the core's limit, with a little to spare. */
const MAX_SECONDS = Math.floor((MAX_SOUND - 44) / (RATE * 2)) - 5;
const pairName = (pair: Pair) => PAIRS.find(([value]) => value === pair)?.[1] ?? pair;

/**
 * Interpreter: record or type, and a model in the core (`crates/interpreter`) writes down the exact words, translates
 * them and labels who spoke, on the member's credit. Projects keep what was heard; sound is not kept.
 */
export function InterpreterApp({ bar }: Bar) {
  const [open, setOpen] = useState<string | null>(null);
  return <section aria-label="Interpreter" className="flex min-h-0 flex-1 flex-col">
    {open ? <One key={open} id={open} bar={bar} onBack={() => setOpen(null)} /> : <Projects bar={bar} onOpen={setOpen} />}
  </section>;
}

function Projects({ bar, onOpen }: Bar & { onOpen: (id: string) => void }) {
  const changed = usePanelStore((state) => state.changed);
  const [archived, setArchived] = useState(false);
  const [projects, setProjects] = useState<ProjectSummary[]>();
  const [loadProblem, setLoadProblem] = useState<string | null>(null);
  const [again, setAgain] = useState(0);
  const [making, setMaking] = useState(false);
  const [title, setTitle] = useState("");
  const [pair, setPair] = useState<Pair>("th-en");
  const key = useRef(crypto.randomUUID());
  const { busy, problem, act } = useAct(() => setAgain((count) => count + 1));

  useEffect(() => {
    let live = true;
    interpreterClient.projects(archived).then(
      (list) => { if (live) { setProjects(list); setLoadProblem(null); } },
      (failure) => { if (live) setLoadProblem(errorText(failure)); },
    );
    return () => { live = false; };
  }, [archived, again, changed]);

  const create = () => act(async () => {
    const id = await interpreterClient.create(title, pair, key.current);
    key.current = crypto.randomUUID();
    setTitle("");
    setMaking(false);
    onOpen(id);
  });

  return <>
    <AppBar
      slot={bar}
      crumbs={[{ label: archived ? "Archived projects" : "Interpreter" }]}
      menu={[
        { label: archived ? "Open projects" : "Archived projects", icon: archived ? ArchiveRestore : Archive, onSelect: () => setArchived(!archived) },
        { label: "Reload", icon: RefreshCw, onSelect: () => setAgain((count) => count + 1) },
      ]}
    >
      {!archived ? <Button type="button" size="sm" variant="accent" onClick={() => setMaking(true)} className="h-10 @md:h-8"><Plus aria-hidden="true" />New</Button> : null}
    </AppBar>
    <ScrollArea className="min-h-0 flex-1">
      <div className="flex flex-col gap-3 p-3">
        {making ? <form className="flex flex-col gap-2 rounded-lg border border-border p-3" onSubmit={(event) => { event.preventDefault(); void create(); }}>
          <Input autoFocus value={title} onChange={(event) => setTitle(event.target.value)} placeholder="What is it? e.g. Clinic visit" maxLength={120} aria-label="Project title" />
          <select value={pair} onChange={(event) => setPair(event.target.value as Pair)} aria-label="Languages"
            className="h-10 rounded-md border border-input bg-transparent px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring @md:h-8">
            {PAIRS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" size="sm" className="h-10 @md:h-8" onClick={() => setMaking(false)}>Cancel</Button>
            <Button type="submit" variant="accent" size="sm" className="h-10 @md:h-8" disabled={busy || !title.trim()}>Make project</Button>
          </div>
        </form> : null}
        {problem ?? loadProblem ? <p role="alert" className="text-sm text-destructive">{problem ?? loadProblem}</p> : null}
        {!projects && !loadProblem ? <p className="text-sm text-muted-foreground">Loading…</p> : null}
        {projects?.length === 0 && !making ? <div className="flex flex-col items-start gap-2 py-6 text-sm text-muted-foreground">
          <p>{archived ? "No archived projects." : "Make a project, pick the two languages, then record or type. A model writes down the exact words, translates them and labels who spoke. It uses your credit; sound is not kept."}</p>
          {!archived ? <Button type="button" variant="accent" size="sm" className="h-10 @md:h-8" onClick={() => setMaking(true)}><Plus aria-hidden="true" />New project</Button> : null}
        </div> : null}
        <ul className="flex flex-col gap-2">
          {projects?.map((project) => <li key={project.id}>
            <button type="button" onClick={() => onOpen(project.id)}
              className="flex min-h-10 w-full flex-col gap-1 rounded-lg border border-border bg-transparent p-3 text-left outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring">
              <span className="truncate text-sm font-medium">{project.title}</span>
              <span className="text-xs text-muted-foreground">{pairName(project.pair)} · {project.pieces} {project.pieces === 1 ? "piece" : "pieces"}</span>
            </button>
          </li>)}
        </ul>
      </div>
    </ScrollArea>
  </>;
}

function One({ id, bar, onBack }: Bar & { id: string; onBack: () => void }) {
  const [project, setProject] = useState<Project>();
  const [loadProblem, setLoadProblem] = useState<string | null>(null);
  const [again, setAgain] = useState(0);
  const [text, setText] = useState("");
  const [recording, setRecording] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const finishRef = useRef<() => Promise<void>>(async () => undefined);
  const [sending, setSending] = useState(false);
  const { busy, problem, act } = useAct(() => setAgain((count) => count + 1));
  const rec = useRef<{ stop: () => Promise<Float32Array[]> } | null>(null);
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let live = true;
    interpreterClient.project(id).then(
      (loaded) => { if (live) { setProject(loaded); setLoadProblem(null); } },
      (failure) => { if (live) setLoadProblem(errorText(failure)); },
    );
    return () => { live = false; };
  }, [id, again]);
  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [project?.pieces.length]);
  useEffect(() => () => { void rec.current?.stop(); }, []);

  const start = () => act(async () => {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
    const context = new AudioContext({ sampleRate: RATE });
    const source = context.createMediaStreamSource(stream);
    const node = context.createScriptProcessor(4096, 1, 1);
    const parts: Float32Array[] = [];
    node.onaudioprocess = (event) => { parts.push(new Float32Array(event.inputBuffer.getChannelData(0))); };
    source.connect(node);
    node.connect(context.destination);
    let elapsed = 0;
    const clock = setInterval(() => {
      elapsed += 1;
      setSeconds(elapsed);
      if (elapsed >= MAX_SECONDS) void finishRef.current();
    }, 1000);
    const stop = async () => {
      clearInterval(clock);
      node.disconnect();
      source.disconnect();
      stream.getTracks().forEach((track) => track.stop());
      await context.close();
      rec.current = null;
      return parts;
    };
    rec.current = { stop };
    setSeconds(0);
    setRecording(true);
  });

  const finish = async () => {
    const parts = await rec.current?.stop();
    setRecording(false);
    if (!parts?.length) return;
    setSending(true);
    await act(async () => {
      try { await interpreterClient.sound(id, wav(parts, RATE), crypto.randomUUID()); } finally { setSending(false); }
    });
  };
  useEffect(() => { finishRef.current = finish; });

  const send = () => act(async () => {
    await interpreterClient.text(id, text, crypto.randomUUID());
    setText("");
  });

  return <>
    <AppBar
      slot={bar}
      crumbs={[{ label: "Interpreter", onSelect: onBack }, { label: project?.title ?? "…" }]}
      menu={[
        { label: "All projects", icon: ArrowLeft, onSelect: onBack },
        { label: project?.archived ? "Bring back" : "Archive", icon: project?.archived ? ArchiveRestore : Archive, onSelect: () => { void act(async () => { await interpreterClient.change(id, { archived: !project?.archived }); }); } },
        { label: "Reload", icon: RefreshCw, onSelect: () => setAgain((count) => count + 1), separated: true },
      ]}
    />
    <ScrollArea className="min-h-0 flex-1">
      <div className="flex flex-col gap-3 p-3">
        {project ? <p className="text-xs text-muted-foreground">{pairName(project.pair)}</p> : null}
        {loadProblem ? <p role="alert" className="text-sm text-destructive">{loadProblem}</p> : null}
        {!project && !loadProblem ? <p className="text-sm text-muted-foreground">Loading…</p> : null}
        {project?.pieces.length === 0 ? <p className="py-4 text-sm text-muted-foreground">Nothing yet. Press the microphone and speak, or type a line below.</p> : null}
        {project?.pieces.map((piece) => <PieceView key={piece.id} piece={piece} />)}
        {sending ? <p className="text-sm text-muted-foreground">Listening to it…</p> : null}
        <div ref={end} />
      </div>
    </ScrollArea>
    <div className="flex flex-col gap-2 border-t border-border p-3">
      {problem ? <p role="alert" className="text-sm text-destructive">{problem}</p> : null}
      <form className="flex items-center gap-2" onSubmit={(event) => { event.preventDefault(); if (text.trim()) void send(); }}>
        <Button type="button" variant={recording ? "destructive" : "accent"} size="icon" className="size-10 shrink-0" disabled={busy && !recording} aria-label={recording ? "Stop and interpret" : "Record"}
          onClick={() => { void (recording ? finish() : start()); }}>
          {recording ? <Square aria-hidden="true" /> : <Mic aria-hidden="true" />}
        </Button>
        {recording ? <span className="flex-1 text-sm tabular-nums text-muted-foreground" aria-live="off">Recording {seconds}s of {MAX_SECONDS}s</span> : <>
          <Input value={text} onChange={(event) => setText(event.target.value)} placeholder="Or type a line to translate" maxLength={4000} aria-label="Text to translate" className="min-w-0 flex-1" />
          <Button type="submit" size="icon" variant="ghost" className="size-10 shrink-0" disabled={busy || !text.trim()} aria-label="Translate"><Send aria-hidden="true" /></Button>
        </>}
      </form>
    </div>
  </>;
}

const LANGUAGE: Record<Piece["language"], string> = { th: "Thai", en: "English", my: "Burmese", none: "No speech" };

function PieceView({ piece }: { piece: Piece }) {
  if (piece.language === "none") return <p className="text-xs text-muted-foreground">No speech heard.</p>;
  const turns = piece.turns.length > 1 ? piece.turns : [{ speaker: "", transcript: piece.transcript, translation: piece.translation }];
  return <div className="flex flex-col gap-2 rounded-lg border border-border p-3">
    <span className="text-xs text-muted-foreground">{LANGUAGE[piece.language]}{piece.source === "text" ? " · typed" : ""}</span>
    {turns.map((turn, index) => <div key={index} className="flex flex-col gap-0.5">
      <p lang={piece.language} className="text-sm">{turn.speaker ? <b className="mr-1 text-muted-foreground">{turn.speaker}</b> : null}{turn.transcript}</p>
      {turn.translation ? <p className="text-sm text-muted-foreground">{turn.translation}</p> : null}
    </div>)}
  </div>;
}
