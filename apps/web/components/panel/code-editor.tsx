"use client";

/** A project's files in the editor VS Code is built on (Monaco). The files are the project's own, kept by the core
 * (`crates/files`), so they open with no machine running; a machine, when there is one, only adds the page and the
 * terminal, and a save is written to it too so what runs is what you see. */
import { useCallback, useEffect, useMemo, useState } from "react";
import Editor from "@monaco-editor/react";
import { useTheme } from "next-themes";
import { ChevronDown, ChevronRight, FileText, Folder, RefreshCw } from "lucide-react";
import { createTaraApps, createTaraSandboxes } from "@tara/sdk";

import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { errorText } from "@/lib/api";
import { authorization } from "@/lib/core";
import { CodePreview } from "@/components/panel/code-preview";
import { CodeTerminal } from "@/components/panel/code-terminal";

const FOLDER = "/home/user/project";
/** Larger files are not opened in the editor. */

const sandboxes = createTaraSandboxes({
  baseUrl: "",
  token: () => authorization().then(({ authorization }) => authorization.slice("Bearer ".length)),
});

const apps = createTaraApps({
  baseUrl: "",
  token: () => authorization().then(({ authorization }) => authorization.slice("Bearer ".length)),
});
const code = (action: string, args: Record<string, unknown>) => apps.run("code", action, args, { key: crypto.randomUUID() }).then((answer) => answer.result as Record<string, unknown>);

const LANGUAGES: Record<string, string> = {
  ts: "typescript", tsx: "typescript", js: "javascript", jsx: "javascript", mjs: "javascript", cjs: "javascript", json: "json",
  css: "css", scss: "scss", html: "html", md: "markdown", py: "python", rs: "rust", go: "go", java: "java", rb: "ruby",
  php: "php", sh: "shell", yml: "yaml", yaml: "yaml", toml: "ini", sql: "sql", c: "c", h: "c", cpp: "cpp", cs: "csharp",
  swift: "swift", kt: "kotlin", xml: "xml", svg: "xml", vue: "html", dockerfile: "dockerfile",
};
const language = (path: string) => {
  const name = path.split("/").pop()!.toLowerCase();
  return LANGUAGES[name === "dockerfile" ? "dockerfile" : name.split(".").pop() ?? ""] ?? "plaintext";
};

type Node = { name: string; path: string; children?: Node[] };

function tree(paths: string[]): Node[] {
  const root: Node = { name: "", path: "", children: [] };
  for (const path of paths) {
    let at = root;
    path.split("/").forEach((part, index, parts) => {
      const here = parts.slice(0, index + 1).join("/");
      let next = at.children!.find((child) => child.name === part);
      if (!next) {
        next = { name: part, path: here, ...(index < parts.length - 1 ? { children: [] } : {}) };
        at.children!.push(next);
      }
      at = next;
    });
  }
  const sort = (nodes: Node[]): Node[] =>
    nodes.sort((a, b) => Number(!a.children) - Number(!b.children) || a.name.localeCompare(b.name)).map((node) => (node.children ? { ...node, children: sort(node.children) } : node));
  return sort(root.children!);
}

async function findFiles(projectId: string) {
  const answer = (await code("list_files", { projectId })) as { files: { path: string }[] };
  return answer.files.map((file) => file.path);
}

export function CodeEditor({ projectId, sandboxId, name, onBack, onAsk, startOnPage }: { projectId?: string; sandboxId?: string | null; name: string; onBack: () => void; onAsk: (text: string) => void; /** A port to show the page of at once. */ startOnPage?: number }) {
  /** The terminal starts when first shown and then stays, so the shell is kept while switching views. */
  const [seen, setSeen] = useState(false);
  const [view, setView] = useState<"code" | "both" | "preview" | "terminal">(startOnPage ? "preview" : "code");
  const [saves, setSaves] = useState(0);
  const { resolvedTheme } = useTheme();
  const [files, setFiles] = useState<string[]>();
  const [open, setOpen] = useState<string>();
  const [text, setText] = useState("");
  const [saved, setSaved] = useState("");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  const list = useCallback(async () => {
    setError(undefined);
    try {
      setFiles(projectId ? await findFiles(projectId) : []);
    } catch (problem) {
      setError(errorText(problem));
    }
  }, [projectId]);
  useEffect(() => {
    let stale = false;
    (projectId ? findFiles(projectId) : Promise.resolve([])).then(
      (found) => { if (!stale) setFiles(found); },
      (problem) => { if (!stale) setError(errorText(problem)); },
    );
    return () => { stale = true; };
  }, [projectId]);

  const choose = async (path: string) => {
    if (text !== saved && !window.confirm("Leave without saving this file?")) return;
    setBusy(true);
    setError(undefined);
    try {
      const content = String((await code("read_file", { projectId, path })).content);
      setOpen(path);
      setText(content);
      setSaved(content);
    } catch (problem) {
      setError(errorText(problem));
    } finally {
      setBusy(false);
    }
  };

  const save = useCallback(async () => {
    if (!open || !projectId || text === saved) return;
    setBusy(true);
    setError(undefined);
    try {
      await code("write_file", { projectId, path: open, content: text });
      if (sandboxId) await sandboxes.writeFile(sandboxId, `${FOLDER}/${open}`, text).catch(() => undefined);
      setSaved(text);
      setSaves((count) => count + 1);
    } catch (problem) {
      setError(errorText(problem));
    } finally {
      setBusy(false);
    }
  }, [open, text, saved, projectId, sandboxId]);

  const remove = async () => {
    if (!open || !projectId || !window.confirm(`Delete ${open}? Tara keeps no copy.`)) return;
    setBusy(true);
    setError(undefined);
    try {
      await code("delete_file", { projectId, path: open });
      setOpen(undefined);
      setText("");
      setSaved("");
      await list();
    } catch (problem) {
      setError(errorText(problem));
    } finally {
      setBusy(false);
    }
  };

  const [fresh, setFresh] = useState("");
  const make = async () => {
    const path = fresh.trim();
    if (!path || !projectId) return;
    setBusy(true);
    setError(undefined);
    try {
      await code("write_file", { projectId, path, content: "" });
      setFresh("");
      await list();
      setOpen(path);
      setText("");
      setSaved("");
    } catch (problem) {
      setError(errorText(problem));
    } finally {
      setBusy(false);
    }
  };

  const nodes = useMemo(() => tree(files ?? []), [files]);

  return <div className="flex min-h-0 flex-1 flex-col">
    <div className="flex items-center gap-2 border-b border-border px-2 py-1.5">
      <Button size="sm" variant="ghost" onClick={onBack}>← Projects</Button>
      <p className="min-w-0 flex-1 truncate text-sm">{name}{open ? <span className="text-muted-foreground"> / {open}{text !== saved ? " •" : ""}</span> : null}</p>
      <span role="group" aria-label="View" className="flex rounded-md border border-border">
        {(sandboxId ? (["code", "both", "preview", "terminal"] as const) : (["code"] as const)).map((choice) => <Button key={choice} size="xs" variant={view === choice ? "accent" : "ghost"} aria-pressed={view === choice} onClick={() => { if (choice === "terminal") setSeen(true); setView(choice); }}>{choice === "code" ? "Code" : choice === "both" ? "Both" : choice === "preview" ? "Page" : "Terminal"}</Button>)}
      </span>
      <Button size="sm" variant="ghost" aria-label="Reload files" onClick={() => void list()}><RefreshCw /></Button>
      <Button size="sm" variant="outline" disabled={!open || busy} onClick={() => onAsk(`In the project "${name}", work on the file ${open}: `)}>Ask Tara</Button>
      <Button size="sm" variant="ghost" disabled={!open || busy} onClick={() => void remove()}>Delete</Button>
      <Button size="sm" variant="accent" disabled={!open || text === saved || busy} onClick={() => void save()}>Save file</Button>
    </div>
    {error ? <p role="alert" className="px-3 py-1 text-sm text-destructive">{error}</p> : null}
    <div className={`flex min-h-0 flex-1 ${view === "preview" || view === "terminal" ? "hidden" : ""}`}>
      <ScrollArea className="w-52 shrink-0 border-r border-border">
        <div className="py-1 text-sm">
          <form className="flex gap-1 px-2 pb-1" onSubmit={(event) => { event.preventDefault(); void make(); }}>
            <input value={fresh} onChange={(event) => setFresh(event.target.value)} placeholder="New file: src/app.js" aria-label="New file path" maxLength={200}
              className="min-w-0 flex-1 rounded-md border border-border bg-background px-2 py-1 text-xs" />
            <Button size="xs" variant="outline" type="submit" disabled={busy || !fresh.trim()}>Add</Button>
          </form>
          {!files ? <p className="px-3 text-muted-foreground">Loading…</p> : !files.length ? <p className="px-3 text-muted-foreground">No files yet.</p> : null}
          {nodes.map((node) => <Branch key={node.path} node={node} depth={0} open={open} onChoose={(path) => void choose(path)} />)}
        </div>
      </ScrollArea>
      <div className="min-w-0 flex-1">
        {open
          ? <Editor
            path={open}
            language={language(open)}
            value={text}
            theme={resolvedTheme === "dark" ? "vs-dark" : "light"}
            onChange={(value) => setText(value ?? "")}
            onMount={(editor, monaco) => editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => document.getElementById("code-save")?.click())}
            options={{ minimap: { enabled: false }, fontSize: 13, scrollBeyondLastLine: false, automaticLayout: true, tabSize: 2 }}
          />
          : <p className="p-4 text-sm text-muted-foreground">Pick a file to read or change it.</p>}
        <button id="code-save" type="button" hidden onClick={() => void save()} />
      </div>
    </div>
    {sandboxId && seen ? <div className={`flex min-h-0 flex-1 flex-col ${view === "terminal" ? "" : "hidden"}`}><CodeTerminal sandboxId={sandboxId} visible={view === "terminal"} /></div> : null}
    {!sandboxId || view === "code" || view === "terminal" ? null : <div className={`flex min-h-0 flex-col ${view === "both" ? "h-1/2 border-t border-border" : "flex-1"}`}><CodePreview sandboxId={sandboxId} reloadKey={saves} onAsk={onAsk} port={startOnPage} /></div>}
  </div>;
}

function Branch({ node, depth, open, onChoose }: { node: Node; depth: number; open?: string; onChoose: (path: string) => void }) {
  const [expanded, setExpanded] = useState(false);
  const pad = { paddingLeft: 8 + depth * 12 };
  if (!node.children) {
    return <button type="button" style={pad} onClick={() => onChoose(node.path)}
      className={`flex w-full items-center gap-1.5 py-0.5 pr-2 text-left hover:bg-muted ${open === node.path ? "bg-muted font-medium" : ""}`}>
      <FileText className="size-3.5 shrink-0 text-muted-foreground" /><span className="truncate">{node.name}</span>
    </button>;
  }
  return <>
    <button type="button" style={pad} onClick={() => setExpanded(!expanded)} className="flex w-full items-center gap-1 py-0.5 pr-2 text-left hover:bg-muted">
      {expanded ? <ChevronDown className="size-3.5 shrink-0" /> : <ChevronRight className="size-3.5 shrink-0" />}
      <Folder className="size-3.5 shrink-0 text-muted-foreground" /><span className="truncate">{node.name}</span>
    </button>
    {expanded ? node.children.map((child) => <Branch key={child.path} node={child} depth={depth + 1} open={open} onChoose={onChoose} />) : null}
  </>;
}
