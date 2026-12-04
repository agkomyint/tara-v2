"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { Door } from "@/components/door";
import { Button, Notice } from "@/components/ui";
import { signIn } from "@/lib/auth";

export function SignIn() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  async function go() {
    setBusy(true);
    setError(undefined);
    try {
      await signIn();
      router.push("/");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Sign-in did not finish.");
      setBusy(false);
    }
  }

  return (
    <Door title="Tara HQ">
      <p className="text-sm text-muted-foreground">For Tara staff. Sign in with your passkey.</p>
      {error && <Notice>{error}</Notice>}
      <Button size="lg" disabled={busy} onClick={() => void go()}>
        {busy ? "Waiting for your passkey…" : "Sign in with passkey"}
      </Button>
    </Door>
  );
}
