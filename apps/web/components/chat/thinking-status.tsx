"use client";

import { useEffect, useState } from "react";

const toolName = (name: string) => name.replace("__", ".");

/** Delayed thinking indicator: dots own the wait, language owns the work. */
export function ThinkingStatus({ tool, active }: { tool?: string | null; active: boolean }) {
  const [show, setShow] = useState(false);
  useEffect(() => {
    if (!active) return;
    // Hide fast responses entirely so they never flash.
    const timer = setTimeout(() => setShow(true), 250);
    return () => {
      clearTimeout(timer);
      setShow(false);
    };
  }, [active]);
  if (!active || !show) return null;
  const label = tool && tool !== "spawn_agent" ? `Using ${toolName(tool)}…` : "Tuning in…";
  return <p role="status" className="flex animate-in items-center gap-2 text-sm text-muted-foreground duration-200 fade-in">
    <span aria-hidden="true" className="flex items-center gap-1">
      <span className="tara-ai-dot size-1.5 rounded-full bg-current" />
      <span className="tara-ai-dot size-1.5 rounded-full bg-current" style={{ animationDelay: "150ms" }} />
      <span className="tara-ai-dot size-1.5 rounded-full bg-current" style={{ animationDelay: "300ms" }} />
    </span>
    <span className="tara-ai-breathe">{label}</span>
  </p>;
}
