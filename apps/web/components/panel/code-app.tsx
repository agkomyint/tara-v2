"use client";

/** Code projects: Tara's own machines for a person's code. The list, a new project (size, and where its files are kept
 * between sessions), and opening, saving and closing one. The work itself happens in chat, where Tara uses the
 * machine; "Work on it" puts the ask in the message box. Every rule is the core's (`crates/code`). */
import { useCallback, useEffect, useState, type FormEvent } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { errorText } from "@/lib/api";
import { appsClient } from "@/lib/orbit/apps-client";
import { usePanelStore } from "@/stores/panel-store";
import { CodeEditor } from "@/components/panel/code-editor";

type Project = {
  id: string;
  name: string;
  size: string;
  home: "snapshot" | "github" | "pause";
  repo: string | null;
  branch: string | null;
  sandboxId: string | null;
  state: "running" | "paused" | "closed";
  snapshotBytes: number | null;
  savedAt: string | null;
  archived: boolean;
};
type Size = { name: string; cpuCount: number; memoryMb: number; usdPerHour: number };
type Listing = { projects: Project[]; sizes: Size[]; available: boolean };

const HOMES = [
  ["snapshot", "Snapshot", "Packed into Tara's storage when saved, without node_modules and build output."],
  ["github", "GitHub", "Your repository, on its own branch. Needs the GitHub connector."],
  ["pause", "Pause", "The machine sleeps as it is, programs and all."],
] as const;

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString() : "never");

export function CodeApp({ onText }: { onText: (text: string) => void }) {
  const [listing, setListing] = useState<Listing>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState<string>();
  const [making, setMaking] = useState(false);
  const [reading, setReading] = useState<Project>();
  const preview = usePanelStore((state) => state.preview);
  const setPreview = usePanelStore((state) => state.setPreview);

  const load = useCallback(async () => {
    try {
      setListing((await appsClient.run("code", "list", {}, { key: crypto.randomUUID() })).result as Listing);
    } catch (problem) {
      setError(errorText(problem));
    }
  }, []);
  useEffect(() => {
    let stale = false;
    appsClient.run("code", "list", {}, { key: crypto.randomUUID() }).then(
      (found) => { if (!stale) setListing(found.result as Listing); },
      (problem) => { if (!stale) setError(errorText(problem)); },
    );
    return () => { stale = true; };
  }, []);

  const act = async (project: Project, action: "open" | "save" | "close" | "archive", yes = false) => {
    setBusy(`${project.id}:${action}`);
    setError(undefined);
    try {
      const input = action === "archive" ? { projectId: project.id, archived: true } : { projectId: project.id };
      await appsClient.run("code", action, input, { yes, key: crypto.randomUUID() });
      await load();
    } catch (problem) {
      setError(errorText(problem));
    } finally {
      setBusy(undefined);
    }
  };

  // A page Tara started shows first, on the project it belongs to if there is one.
  if (preview) {
    const project = listing?.projects.find((other) => other.sandboxId === preview.sandboxId);
    return <CodeEditor key={`${preview.sandboxId}:${preview.port}`} projectId={project?.id} sandboxId={preview.sandboxId} name={project?.name ?? "Machine"} startOnPage={preview.port}
      onBack={() => { setPreview(null); setReading(undefined); void load(); }} onAsk={onText} />;
  }
  if (reading) return <CodeEditor key={reading.id} projectId={reading.id} sandboxId={reading.sandboxId} name={reading.name} onBack={() => { setReading(undefined); void load(); }} onAsk={onText} />;

  return <ScrollArea className="min-h-0 flex-1">
    <div className="space-y-4 p-4">
      <p className="text-sm text-muted-foreground">
        A project&apos;s files are kept by Tara, so you can read and edit them any time. A Linux machine, paid by the second while open, is only for running, testing and previewing. For a folder on your own computer, run <code>tara local &quot;task&quot;</code> in it.
      </p>
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
      {!listing && !error ? <p className="text-sm text-muted-foreground">Loading…</p> : null}
      {listing && !listing.available ? <p className="text-sm text-muted-foreground">Machines are off on this server.</p> : null}
      {listing
        ? making
          ? <NewProject sizes={listing.sizes} onDone={() => { setMaking(false); void load(); }} onCancel={() => setMaking(false)} />
          : <Button variant="accent" onClick={() => setMaking(true)}>New project</Button>
        : null}
      <ul className="space-y-2">
        {listing?.projects.map((project) => <li key={project.id} className="space-y-2 rounded-xl border border-border bg-card p-3">
          <div className="flex items-baseline justify-between gap-2">
            <p className="truncate text-sm font-medium">{project.name}</p>
            <span className={project.state === "running" ? "text-xs text-accent" : "text-xs text-muted-foreground"}>{project.state}</span>
          </div>
          <p className="text-xs text-muted-foreground">
            {project.size} · {project.home === "github" ? `${project.repo} (${project.branch ?? "tara"})` : project.home} · saved {when(project.savedAt)}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="accent" onClick={() => onText(`Work on my code project "${project.name}" (${project.id}): `)}>Work on it</Button>
            <Button size="sm" variant="outline" onClick={() => setReading(project)}>Files</Button>
            {project.state === "running"
              ? <>
                {project.home !== "pause" ? <Button size="sm" variant="outline" disabled={!!busy} onClick={() => act(project, "save")}>Save</Button> : null}
                <Button size="sm" variant="outline" disabled={!!busy} onClick={() => act(project, "close")}>Close</Button>
              </>
              : <Confirm label="Open" note="Starts its machine for 5 minutes, paid from your credit." disabled={!!busy} onYes={() => act(project, "open", true)} />}
            <Confirm label="Archive" note="Closes it and archives it." disabled={!!busy} onYes={() => act(project, "archive", true)} />
          </div>
        </li>)}
      </ul>
      {listing && !listing.projects.length ? <p className="text-sm text-muted-foreground">No projects yet. Make one here, or ask Tara to.</p> : null}
    </div>
  </ScrollArea>;
}

function Confirm({ label, note, disabled, onYes }: { label: string; note: string; disabled: boolean; onYes: () => void }) {
  const [asking, setAsking] = useState(false);
  if (!asking) return <Button size="sm" variant="ghost" disabled={disabled} onClick={() => setAsking(true)}>{label}</Button>;
  return <span className="flex flex-wrap items-center gap-2 text-xs">
    {note}
    <Button size="sm" variant="accent" onClick={() => { setAsking(false); onYes(); }}>Yes</Button>
    <Button size="sm" variant="ghost" onClick={() => setAsking(false)}>Cancel</Button>
  </span>;
}

function NewProject({ sizes, onDone, onCancel }: { sizes: Size[]; onDone: () => void; onCancel: () => void }) {
  const [name, setName] = useState("");
  const [size, setSize] = useState(sizes[0]?.name ?? "small");
  const [home, setHome] = useState<Project["home"]>("snapshot");
  const [repo, setRepo] = useState("");
  const [branch, setBranch] = useState("");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      const input = { name: name.trim(), size, home, ...(home === "github" ? { repo: repo.trim(), ...(branch.trim() ? { branch: branch.trim() } : {}) } : {}) };
      await appsClient.run("code", "create", input, { key: crypto.randomUUID() });
      onDone();
    } catch (problem) {
      setError(errorText(problem));
    } finally {
      setBusy(false);
    }
  };

  return <form onSubmit={submit} className="space-y-3 rounded-xl border border-border p-3">
    <label className="block space-y-1">
      <span className="text-sm font-medium">Name</span>
      <Input required maxLength={80} value={name} onChange={(event) => setName(event.target.value)} />
    </label>
    <details className="space-y-3 text-sm">
      <summary className="cursor-pointer text-muted-foreground">Machine and storage options (you can leave these)</summary>
    <fieldset className="space-y-1">
      <legend className="text-sm font-medium">Machine</legend>
      {sizes.map((each) => <label key={each.name} className="flex items-center gap-2 text-sm">
        <input type="radio" name="size" checked={size === each.name} onChange={() => setSize(each.name)} />
        {each.name}: {each.cpuCount} vCPU, {Math.round(each.memoryMb / 1024)} GB, ${each.usdPerHour}/hour while open
      </label>)}
    </fieldset>
    <fieldset className="space-y-1">
      <legend className="text-sm font-medium">Where its files are kept</legend>
      {HOMES.map(([value, label, note]) => <label key={value} className="flex items-start gap-2 text-sm">
        <input type="radio" name="home" className="mt-1" checked={home === value} onChange={() => setHome(value)} />
        <span><span className="font-medium">{label}</span> <span className="text-muted-foreground">{note}</span></span>
      </label>)}
    </fieldset>
    {home === "github"
      ? <div className="grid gap-2 sm:grid-cols-2">
        <Input required placeholder="owner/name" value={repo} onChange={(event) => setRepo(event.target.value)} />
        <Input placeholder="branch (tara)" value={branch} onChange={(event) => setBranch(event.target.value)} />
      </div>
      : null}
    </details>
    {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
    <div className="flex gap-2">
      <Button type="submit" variant="accent" disabled={busy}>{busy ? "Making…" : "Make project"}</Button>
      <Button type="button" variant="ghost" onClick={onCancel}>Cancel</Button>
    </div>
  </form>;
}
