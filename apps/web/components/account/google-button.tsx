"use client";

import { useState } from "react";

import { Button } from "@/components/ui/button";
import { api, errorText } from "@/lib/api";

/** `compact` is a small pill that sits inside a card. */
export function GoogleButton({ next, compact = false }: { next: string; compact?: boolean }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function signIn() {
    setBusy(true);
    setError("");
    try {
      window.location.assign(await api.auth.google(next));
    } catch (problem) {
      setError(errorText(problem));
      setBusy(false);
    }
  }
  return (
    <div className={compact ? "flex flex-col items-start gap-2" : "space-y-3"}>
      <Button type="button" variant="accent" size={compact ? "default" : "lg"} className={compact ? "h-9 rounded-full px-4" : "w-full"} disabled={busy} onClick={signIn}>Continue with Google</Button>
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
    </div>
  );
}
