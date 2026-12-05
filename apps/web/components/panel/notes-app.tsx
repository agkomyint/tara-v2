"use client";

import { useState } from "react";
import { Copy, Download, MessageSquarePlus, Trash2 } from "lucide-react";

import { AppBar } from "@/components/panel/app-bar";
import { Button } from "@/components/ui/button";
import { download } from "@/lib/download";
import { useWorkspaceStore } from "@/stores/workspace-store";

function saved(key: string) {
  try {
    return localStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
}

type Props = { bar: HTMLElement | null; onText: (text: string) => void };

/** One note per person on this device. It is never sent unless they add it to the chat. */
export function NotesApp(props: Props) {
  const owner = useWorkspaceStore((state) => (state.viewer.status === "user" ? state.viewer.user.id : "guest"));
  return <Note key={owner} storageKey={`tara:v2:note:${owner}`} {...props} />;
}

function Note({ storageKey, bar, onText }: Props & { storageKey: string }) {
  const [text, setText] = useState(() => saved(storageKey));
  const [notice, setNotice] = useState<string | null>(null);
  /** What Clear took away, until something else is typed. */
  const [cleared, setCleared] = useState<string | null>(null);
  const empty = !text.trim();

  const keep = (next: string) => {
    setText(next);
    try {
      localStorage.setItem(storageKey, next);
    } catch { /* private mode: kept for this visit */ }
  };
  const say = (message: string | null) => {
    setNotice(message);
    setCleared(null);
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      say("Copied");
    } catch {
      say("Your browser did not allow copying.");
    }
  };

  return <div className="flex min-h-0 flex-1 flex-col">
    <AppBar slot={bar} menu={[
      { label: "Copy all", icon: Copy, onSelect: () => void copy(), disabled: empty },
      { label: "Download as text", icon: Download, onSelect: () => download("note.txt", new Blob([text], { type: "text/plain" })), disabled: empty },
      { label: "Clear note", icon: Trash2, onSelect: () => { setCleared(text); setNotice("Note cleared"); keep(""); }, disabled: empty, separated: true },
    ]}>
      <Button type="button" variant="accent" size="xs" aria-label="Add to chat" title="Add to chat" disabled={empty} onClick={() => onText(text.trim())}><MessageSquarePlus aria-hidden="true" /><span className="hidden @3xs:inline">Add to chat</span></Button>
    </AppBar>
    <textarea
      value={text}
      onChange={(event) => {
        say(null);
        keep(event.target.value);
      }}
      aria-label="Note"
      placeholder="Jot something down…"
      className="min-h-0 flex-1 resize-none bg-transparent p-4 text-sm leading-relaxed outline-none placeholder:text-muted-foreground"
    />
    <div className="flex items-center gap-2 px-4 py-1.5 text-xs text-muted-foreground">
      <span role="status" className="min-w-0 truncate">{notice ?? "Saved in this browser"}</span>
      {cleared === null ? null : <Button type="button" variant="link" size="xs" className="px-0" onClick={() => { keep(cleared); say(null); }}>Undo</Button>}
    </div>
  </div>;
}
