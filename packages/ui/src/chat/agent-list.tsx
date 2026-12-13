import type { ChatAgent } from "@tara/sdk";
import { Check, LoaderCircle, Square, X } from "lucide-react";

const word = { queued: "Waiting", running: "Working", waiting: "Waiting", done: "Done", failed: "Failed", stopped: "Stopped" };

/** The subagents one reply started, and how far each has got. */
export function AgentList({ agents }: { agents: ChatAgent[] }) {
  if (!agents.length) return null;
  const done = agents.filter((agent) => agent.status === "done").length;
  return <details className="rounded-lg border border-border bg-muted/30 px-3 py-2 text-sm">
    <summary className="cursor-pointer text-muted-foreground">{agents.length === 1 ? "1 subagent" : `${agents.length} subagents`} · {done} done</summary>
    <ul className="mt-2 space-y-1.5">
      {agents.map((agent) => <li key={agent.id} className="tara-ai-tool-row flex items-start gap-2">
        <span className="mt-0.5 shrink-0 text-muted-foreground" title={word[agent.status]}>
          {agent.status === "done" ? <Check className="size-3.5" aria-label={word.done} />
            : agent.status === "failed" ? <X className="size-3.5 text-destructive" aria-label={word.failed} />
              : agent.status === "stopped" ? <Square className="size-3.5" aria-label={word.stopped} />
                : <LoaderCircle className="size-3.5 motion-safe:animate-spin text-accent" aria-label={word[agent.status]} />}
        </span>
        <span className="min-w-0 flex-1 truncate">{agent.task}</span>
      </li>)}
    </ul>
  </details>;
}
