"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { Door } from "@/components/door";
import { Button, Notice } from "@/components/ui";
import { enroll } from "@/lib/auth";

export function Enroll() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  async function go() {
    // After `#`, so the token was never sent with the page request.
    const token = window.location.hash.slice(1);
    if (!token) return setError("Open the whole invite link you were given.");
    setBusy(true);
    setError(undefined);
    try {
      await enroll(token);
      router.replace("/passkeys");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "The passkey was not saved.");
      setBusy(false);
    }
  }

  return (
    <Door title="Set up your passkey">
      <p className="text-sm text-muted-foreground">
        This link works once. It saves a passkey on this device, and replaces any passkey you had for HQ before.
      </p>
      {error && <Notice>{error}</Notice>}
      <Button size="lg" disabled={busy} onClick={() => void go()}>
        {busy ? "Waiting for your passkey…" : "Create passkey"}
      </Button>
    </Door>
  );
}
