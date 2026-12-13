import type { User } from "@tara/sdk";
import { TaraLogo } from "@tara/ui/brand/tara-logo";
import { Button } from "@tara/ui/ui/button";
import { ScrollArea } from "@tara/ui/ui/scroll-area";
import { LogOut, Plus, Trash2 } from "lucide-react";
import { useState } from "react";

import { useStore } from "./store";

/** Deleting asks a second press, so a chat is never lost to one stray click. */
function DeleteChat({ title, onDelete }: { title: string; onDelete: () => void }) {
  const [armed, setArmed] = useState(false);
  return <button type="button" aria-label={armed ? `Confirm delete ${title}` : `Delete ${title}`} onBlur={() => setArmed(false)} onClick={() => (armed ? onDelete() : setArmed(true))}
    className={`mr-1 grid h-7 shrink-0 place-items-center rounded-md px-1.5 text-xs outline-none focus-visible:opacity-100 group-hover/row:opacity-100 ${armed ? "bg-destructive/15 text-destructive opacity-100" : "w-7 text-muted-foreground opacity-0 hover:text-foreground"}`}>
    {armed ? "Delete?" : <Trash2 className="size-3.5" aria-hidden="true" />}
  </button>;
}

/** The person's chats, newest first, and who is signed in. */
export function Sidebar({ user }: { user: User }) {
  const sessions = useStore((state) => state.sessions);
  const current = useStore((state) => state.current);
  const open = useStore((state) => state.open);
  const remove = useStore((state) => state.remove);
  const signOut = useStore((state) => state.signOut);

  return <aside className="hidden w-64 shrink-0 flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground md:flex">
    <div className="flex h-12 items-center px-4"><TaraLogo markClassName="size-6" /></div>
    <div className="px-3 pb-2">
      <Button type="button" variant="outline" className="w-full justify-start gap-2" onClick={() => open(null)}><Plus aria-hidden="true" />New chat</Button>
    </div>
    <ScrollArea className="min-h-0 flex-1 px-2">
      <nav aria-label="Chats" className="flex flex-col gap-0.5 pb-2">
        {sessions.map((session) => <div key={session.id} className={`group/row flex items-center rounded-lg ${current === session.id ? "bg-sidebar-accent text-sidebar-accent-foreground" : "hover:bg-sidebar-accent/60"}`}>
          <button type="button" onClick={() => open(session.id)} className="flex min-w-0 flex-1 items-center gap-2 rounded-lg px-3 py-2 text-left text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <span className="truncate">{session.title}</span>
            {session.asking ? <span className="size-1.5 shrink-0 rounded-full bg-accent" title="Tara is asking you" /> : session.working ? <span className="tara-ai-dot size-1.5 shrink-0 rounded-full bg-muted-foreground" title="Replying" /> : null}
          </button>
          <DeleteChat title={session.title} onDelete={() => void remove(session.id)} />
        </div>)}
      </nav>
    </ScrollArea>
    <div className="flex items-center gap-2 border-t border-sidebar-border px-3 py-2.5">
      <span className="min-w-0 flex-1 truncate text-sm" title={user.email}>{user.name || user.email}</span>
      <Button type="button" variant="ghost" size="icon-sm" aria-label="Sign out" title="Sign out" onClick={() => void signOut()}><LogOut aria-hidden="true" /></Button>
    </div>
  </aside>;
}
