"use client";

import { useState } from "react";

import { Button } from "@/components/ui/button";
import { api, errorText } from "@/lib/api";

export function GoogleButton({ next }: { next: string }) {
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
    <div className="space-y-3">
      <Button variant="accent" size="lg" className="w-full" disabled={busy} onClick={signIn}>Continue with Google</Button>
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
    </div>
  );
}
