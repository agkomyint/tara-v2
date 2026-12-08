"use client";

/** A project's files in the editor VS Code is built on (Monaco), read from and saved to its running machine through
 * the core's sandbox routes. The tree comes from one `find` in the project folder; build output is left out. Saving
 * writes the file on the machine only: the project keeps it once saved (Save in the list, or by Tara). */
import { useCallback, useEffect, useMemo, useState } from "react";
import Editor from "@monaco-editor/react";
import { useTheme } from "next-themes";
import { ChevronDown, ChevronRight, FileText, Folder, RefreshCw } from "lucide-react";
import { createTaraSandboxes } from "@tara/sdk";

import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { errorText } from "@/lib/api";
import { authorization } from "@/lib/core";
import { CodePreview } from "@/components/panel/code-preview";
import { CodeTerminal } from "@/components/panel/code-terminal";

const FOLDER = "/home/user/project";
const SKIP = ["node_modules", ".git", ".next", "dist", "build", "target", ".venv", "__pycache__", ".turbo", ".cache"];
const MAX_FILES = 3000;
/** Larger files are not opened in the editor. */
const MAX_BYTES = 1 << 20;

const sandboxes = createTaraSandboxes({
  baseUrl: "",
  token: () => authorization().then(({ authorization }) => authorization.slice("Bearer ".length)),
});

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

async function findFiles(sandboxId: string) {
  const prune = SKIP.map((dir) => `-name ${dir}`).join(" -o ");
  const result = await sandboxes.exec(sandboxId, `find . \\( ${prune} \\) -prune -o -type f -print | head -n ${MAX_FILES}`, { cwd: FOLDER, seconds: 30 });
  return result.stdout.split("\n").map((line) => line.replace(/^\.\//, "")).filter(Boolean);
}

export function CodeEditor({ sandboxId, name, onBack, onAsk, startOnPage }: { sandboxId: string; name: string; onBack: () => void; onAsk: (text: string) => void; /** A port to show the page of at once. */ startOnPage?: number }) {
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
      setFiles(await findFiles(sandboxId));
    } catch (problem) {
      setError(errorText(problem));
    }
  }, [sandboxId]);
  useEffect(() => {
    let stale = false;
    findFiles(sandboxId).then(
      (found) => { if (!stale) setFiles(found); },
      (problem) => { if (!stale) setError(errorText(problem)); },
    );
    return () => { stale = true; };
  }, [sandboxId]);

  const choose = async (path: string) => {
    if (text !== saved && !window.confirm("Leave without saving this file?")) return;
    setBusy(true);
    setError(undefined);
    try {
      const bytes = await sandboxes.readFile(sandboxId, `${FOLDER}/${path}`);
      if (bytes.byteLength > MAX_BYTES) throw new Error(`This file is ${Math.round(bytes.byteLength / 1024)} KB; the editor opens files up to 1 MB.`);
      const content = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
      if (content.includes("\0")) throw new Error("This is not a text file.");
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
    if (!open || text === saved) return;
    setBusy(true);
    setError(undefined);
    try {
      await sandboxes.writeFile(sandboxId, `${FOLDER}/${open}`, text);
      setSaved(text);
      setSaves((count) => count + 1);
    } catch (problem) {
      setError(errorText(problem));
    } finally {
      setBusy(false);
    }
  }, [open, text, saved, sandboxId]);

  const nodes = useMemo(() => tree(files ?? []), [files]);

  return <div className="flex min-h-0 flex-1 flex-col">
    <div className="flex items-center gap-2 border-b border-border px-2 py-1.5">
      <Button size="sm" variant="ghost" onClick={onBack}>← Projects</Button>
      <p className="min-w-0 flex-1 truncate text-sm">{name}{open ? <span className="text-muted-foreground"> / {open}{text !== saved ? " •" : ""}</span> : null}</p>
      <span role="group" aria-label="View" className="flex rounded-md border border-border">
        {(["code", "both", "preview", "terminal"] as const).map((choice) => <Button key={choice} size="xs" variant={view === choice ? "accent" : "ghost"} aria-pressed={view === choice} onClick={() => { if (choice === "terminal") setSeen(true); setView(choice); }}>{choice === "code" ? "Code" : choice === "both" ? "Both" : choice === "preview" ? "Page" : "Terminal"}</Button>)}
      </span>
      <Button size="sm" variant="ghost" aria-label="Reload files" onClick={() => void list()}><RefreshCw /></Button>
      <Button size="sm" variant="accent" disabled={!open || text === saved || busy} onClick={() => void save()}>Save file</Button>
    </div>
    {error ? <p role="alert" className="px-3 py-1 text-sm text-destructive">{error}</p> : null}
    <div className={`flex min-h-0 flex-1 ${view === "preview" || view === "terminal" ? "hidden" : ""}`}>
      <ScrollArea className="w-52 shrink-0 border-r border-border">
        <div className="py-1 text-sm">
          {!files ? <p className="px-3 text-muted-foreground">Loading…</p> : !files.length ? <p className="px-3 text-muted-foreground">No files yet.</p> : null}
          {nodes.map((node) => <Branch key={node.path} node={node} depth={0} open={open} onChoose={(path) => void choose(path)} />)}
          {files && files.length >= MAX_FILES ? <p className="px-3 text-xs text-muted-foreground">Only the first {MAX_FILES} files are listed.</p> : null}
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
    {seen ? <div className={`flex min-h-0 flex-1 flex-col ${view === "terminal" ? "" : "hidden"}`}><CodeTerminal sandboxId={sandboxId} visible={view === "terminal"} /></div> : null}
    {view === "code" || view === "terminal" ? null : <div className={`flex min-h-0 flex-col ${view === "both" ? "h-1/2 border-t border-border" : "flex-1"}`}><CodePreview sandboxId={sandboxId} reloadKey={saves} onAsk={onAsk} port={startOnPage} /></div>}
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
