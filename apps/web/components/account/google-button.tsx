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
      // Sent here by another agent's sign-in: the signed query goes along so it can carry on afterwards.
      const query = window.location.search.slice(1);
      window.location.assign(await api.auth.google(next, new URLSearchParams(query).has("sig") ? query : undefined));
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
