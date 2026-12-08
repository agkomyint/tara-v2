"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type { ChatSummary } from "@tara/sdk";
import { MessageSquare, Search } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { chatClient } from "@/lib/chat/client";
import { ScrollArea } from "@/components/ui/scroll-area";

export function SearchDialog({ onNavigate }: { onNavigate: () => void }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<{ query: string; chats: ChatSummary[] }>({ query: "", chats: [] });
  const asked = query.trim();
  const results = asked ? found.chats : [];

  // The server searches titles and messages, a moment after typing pauses.
  useEffect(() => {
    if (!open || !asked) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      chatClient.list(asked, controller.signal).then((chats) => setFound({ query: asked, chats }), () => {});
    }, 200);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [open, asked]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLocaleLowerCase() !== "k") return;
      event.preventDefault();
      setOpen(true);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  return <>
    <Button type="button" variant="ghost" size="icon-sm" className="rounded-lg [&_svg]:size-3.5" aria-label="Search" title="Search (Ctrl/Cmd+K)" onClick={() => setOpen(true)}>
      <Search className="size-3.5" aria-hidden="true" />
    </Button>
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="top-[12vh] max-h-[76vh] translate-y-0 flex-col gap-0 overflow-hidden p-0 flex">
        <DialogHeader className="sr-only"><DialogTitle>Search your sessions</DialogTitle><DialogDescription>Search your session history.</DialogDescription></DialogHeader>
        <div className="flex items-center gap-2 border-b border-border px-4">
          <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <Input type="search" aria-label="Search your sessions" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search session history…" autoComplete="off" autoFocus className="h-12 border-0 px-0 shadow-none focus-visible:ring-0" />
        </div>
        <ScrollArea className="min-h-52">
        <ul className="space-y-1 p-2" aria-live="polite">
          {results.map((session) => <li key={session.id}>
            <Link href={`/chat/${session.id}`} onClick={() => { setOpen(false); onNavigate(); }} className="flex min-h-12 items-center gap-3 rounded-md px-2 text-sm hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring">
              <MessageSquare className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" /><span className="truncate font-medium">{session.title}</span>
            </Link>
          </li>)}
          {results.length === 0 ? <li className="px-6 py-16 text-center text-sm text-muted-foreground">{!asked ? "Find past conversations." : found.query === asked ? `No matches for “${asked}”` : "Searching…"}</li> : null}
        </ul>
        </ScrollArea>
      </DialogContent>
    </Dialog>
  </>;
}
