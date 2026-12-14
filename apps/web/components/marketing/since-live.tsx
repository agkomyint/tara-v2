"use client";

import { useEffect, useState } from "react";
import { duration } from "@/lib/github-stats";

/** Counts up from the moment the latest deploy finished. */
export function SinceLive({ liveAt }: { liveAt: string }) {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  return <span className="tabular-nums">{now === null ? "…" : duration((now - Date.parse(liveAt)) / 1000)}</span>;
}
