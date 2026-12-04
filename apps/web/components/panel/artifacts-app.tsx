"use client";

import type { Artifact, ArtifactSummary } from "@tara/sdk";
import { useEffect, useState } from "react";
import { Archive, ArchiveRestore, ArrowLeft, Sparkles } from "lucide-react";

import { SignedIn } from "@/components/account/signed-in";
import { ArtifactFrame } from "@/components/panel/artifact-frame";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { errorText } from "@/lib/api";
import { artifactsClient } from "@/lib/artifacts/client";
import { usePanelStore } from "@/stores/panel-store";

const IDEA = "Make me an artifact: ";
const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });

export function ArtifactsApp({ onText }: { onText: (text: string) => void }) {
  const open = usePanelStore((state) => state.artifact);
  const setArtifact = usePanelStore((state) => state.setArtifact);
  const changed = usePanelStore((state) => state.changed);

  return <SignedIn>
    {() => open
      ? <Viewer key={open} id={open} changed={changed} onBack={() => setArtifact(null)} />
      : <List changed={changed} onOpen={setArtifact} onText={onText} />}
  </SignedIn>;
}

function List({ changed, onOpen, onText }: { changed: number; onOpen: (id: string) => void; onText: (text: string) => void }) {
  const [archived, setArchived] = useState(false);
  const [loaded, setLoaded] = useState<{ archived: boolean; artifacts: ArtifactSummary[] }>();
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    let stale = false;
    artifactsClient.list(archived).then(
      (artifacts) => { if (!stale) { setLoaded({ archived, artifacts }); setProblem(null); } },
      (failure) => { if (!stale) setProblem(errorText(failure)); },
    );
    return () => { stale = true; };
  }, [archived, changed]);

  const artifacts = loaded?.archived === archived ? loaded.artifacts : undefined;

  return <ScrollArea className="flex-1">
    <div className="space-y-3 p-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-medium">{archived ? "Archived" : "Your artifacts"}</h2>
        <Button type="button" variant="ghost" size="xs" onClick={() => setArchived(!archived)}>{archived ? "Show active" : "Show archived"}</Button>
      </div>
      {problem ? <p role="alert" className="text-sm text-destructive">{problem}</p> : null}
      {!artifacts && !problem ? <p className="text-sm text-muted-foreground">Loading…</p> : null}
      {artifacts?.length === 0 ? <p className="text-sm text-muted-foreground">{archived ? "Nothing is archived." : "Nothing yet. Ask Tara in the chat to make a game, a tool or a beat."}</p> : null}
      <ul className="space-y-2">
        {artifacts?.map((artifact) => <li key={artifact.id}>
          <button type="button" onClick={() => onOpen(artifact.id)} className="flex w-full items-center justify-between gap-3 rounded-xl border border-border bg-card p-3 text-left outline-none transition-colors hover:border-accent/60 focus-visible:ring-2 focus-visible:ring-ring">
            <span className="min-w-0 truncate text-sm font-medium">{artifact.title}</span>
            <span className="shrink-0 text-xs text-muted-foreground">v{artifact.version} · {day(artifact.updated_at)}</span>
          </button>
        </li>)}
      </ul>
      {archived ? null : <Button type="button" variant="outline" size="sm" onClick={() => onText(IDEA)}><Sparkles aria-hidden="true" />Ask Tara to make one</Button>}
    </div>
  </ScrollArea>;
}

type View = "preview" | "code" | "versions";

function Viewer({ id, changed, onBack }: { id: string; changed: number; onBack: () => void }) {
  const [artifact, setArtifact] = useState<Artifact>();
  /** Null follows the newest. */
  const [version, setVersion] = useState<number | null>(null);
  const [view, setView] = useState<View>("preview");
  const [file, setFile] = useState("App.jsx");
  const [problem, setProblem] = useState<string | null>(null);
  const [broke, setBroke] = useState<{ of: string; message: string }>();
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let stale = false;
    artifactsClient.read(id, version ?? undefined).then(
      (read) => { if (!stale) { setArtifact(read); setProblem(null); } },
      (failure) => { if (!stale) setProblem(errorText(failure)); },
    );
    return () => { stale = true; };
  }, [id, version, changed, reload]);

  const act = async (change: () => Promise<unknown>) => {
    try {
      await change();
      setVersion(null);
      setReload((now) => now + 1);
      // The lists read again too.
      usePanelStore.setState((state) => ({ changed: state.changed + 1 }));
    } catch (failure) {
      setProblem(errorText(failure));
    }
  };

  const shown = artifact ? `${artifact.id}:${artifact.shown}` : "";
  const code = artifact ? (artifact.files[file] ?? artifact.files["App.jsx"] ?? "") : "";

  return <div className="flex min-h-0 flex-1 flex-col">
    <div className="flex items-center gap-1 border-b border-border px-2 py-1.5">
      <Button type="button" variant="ghost" size="icon-xs" aria-label="All artifacts" title="All artifacts" onClick={onBack}><ArrowLeft aria-hidden="true" /></Button>
      <h2 className="min-w-0 flex-1 truncate text-sm font-medium">{artifact?.title ?? "Artifact"}</h2>
      {artifact ? <Button type="button" variant="ghost" size="icon-xs" aria-label={artifact.archived ? "Restore" : "Archive"} title={artifact.archived ? "Restore" : "Archive"} onClick={() => void act(() => artifactsClient.archive(id, !artifact.archived))}>
        {artifact.archived ? <ArchiveRestore aria-hidden="true" /> : <Archive aria-hidden="true" />}
      </Button> : null}
    </div>
    <div className="flex flex-wrap items-center gap-1 border-b border-border px-2 py-1" role="group" aria-label="View">
      {(["preview", "code", "versions"] as const).map((name) => <Button key={name} type="button" size="xs" variant={view === name ? "secondary" : "ghost"} aria-pressed={view === name} onClick={() => setView(name)} className="capitalize">{name}</Button>)}
      {artifact && artifact.shown !== artifact.version ? <span className="ml-auto text-xs text-muted-foreground">Looking at v{artifact.shown}</span> : null}
    </div>
    {problem ? <p role="alert" className="px-3 py-2 text-sm text-destructive">{problem}</p> : null}
    {!artifact ? (problem ? null : <p className="p-3 text-sm text-muted-foreground">Loading…</p>) : view === "preview" ? <>
      {broke?.of === shown ? <p role="alert" className="max-h-24 overflow-hidden px-3 py-2 text-xs text-destructive">{broke.message} Tell Tara what you see and ask for a fix.</p> : null}
      <ArtifactFrame files={artifact.files} onError={(message) => setBroke({ of: shown, message })} />
    </> : view === "code" ? <>
      <div className="flex flex-wrap gap-1 px-2 py-1.5">
        {Object.keys(artifact.files).map((path) => <Button key={path} type="button" size="xs" variant={path === file ? "secondary" : "ghost"} aria-pressed={path === file} onClick={() => setFile(path)}>{path}</Button>)}
      </div>
      <ScrollArea className="flex-1" orientation="both">
        <pre className="p-3 font-mono text-xs leading-relaxed text-foreground">{code}</pre>
      </ScrollArea>
    </> : <ScrollArea className="flex-1">
      <ul className="space-y-2 p-3">
        {artifact.versions.map((entry) => <li key={entry.number} className="flex items-center gap-2 rounded-lg border border-border p-2">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium">v{entry.number} · {entry.by === "tara" ? "Tara" : "You"} · {day(entry.created_at)}</p>
            {entry.note ? <p className="truncate text-xs text-muted-foreground">{entry.note}</p> : null}
          </div>
          <Button type="button" size="xs" variant="outline" onClick={() => { setVersion(entry.number); setView("preview"); }}>View</Button>
          {entry.number === artifact.version || artifact.archived ? null : <Button type="button" size="xs" variant="ghost" onClick={() => void act(() => artifactsClient.revert(id, entry.number))}>Restore</Button>}
        </li>)}
      </ul>
    </ScrollArea>}
  </div>;
}
