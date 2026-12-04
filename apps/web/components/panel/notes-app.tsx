"use client";

import { useState } from "react";
import { MessageSquarePlus } from "lucide-react";

import { Button } from "@/components/ui/button";
import { useWorkspaceStore } from "@/stores/workspace-store";

function saved(key: string) {
  try {
    return localStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
}

/** One note per person on this device. It is never sent unless they add it to the chat. */
export function NotesApp({ onText }: { onText: (text: string) => void }) {
  const owner = useWorkspaceStore((state) => (state.viewer.status === "user" ? state.viewer.user.id : "guest"));
  return <Note key={owner} storageKey={`tara:v2:note:${owner}`} onText={onText} />;
}

function Note({ storageKey, onText }: { storageKey: string; onText: (text: string) => void }) {
  const [text, setText] = useState(() => saved(storageKey));
  return <div className="flex min-h-0 flex-1 flex-col">
    <textarea
      value={text}
      onChange={(event) => {
        setText(event.target.value);
        try {
          localStorage.setItem(storageKey, event.target.value);
        } catch { /* private mode: kept for this visit */ }
      }}
      aria-label="Note"
      placeholder="Jot something down…"
      className="min-h-0 flex-1 resize-none bg-transparent p-4 text-sm leading-relaxed outline-none placeholder:text-muted-foreground"
    />
    <div className="flex items-center gap-2 border-t border-border p-2">
      <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">Saved in this browser</span>
      <Button type="button" variant="accent" size="sm" disabled={!text.trim()} onClick={() => onText(text.trim())}><MessageSquarePlus aria-hidden="true" />Add to chat</Button>
    </div>
  </div>;
}
