"use client";

import { useState, type FormEvent, type ReactNode } from "react";

import { Button, Dialog, Field, Input, Notice } from "@/components/ui";
import { HqError } from "@/lib/api";
import { signIn } from "@/lib/auth";

/**
 * Every change goes through this: a written reason, kept in the log, and a passkey check
 * when the core says the sign-in is too old.
 */
export function ChangeDialog({
  title,
  action,
  danger,
  ready = true,
  children,
  save,
  onClose,
}: {
  title: string;
  action: string;
  danger?: boolean;
  ready?: boolean;
  children?: ReactNode;
  save: (reason: string) => Promise<void>;
  onClose: () => void;
}) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [confirm, setConfirm] = useState(false);
  const written = reason.trim().length >= 5;

  async function run() {
    setBusy(true);
    setError(undefined);
    try {
      if (confirm) await signIn();
      setConfirm(false);
      await save(reason.trim());
    } catch (failure) {
      if (failure instanceof HqError && failure.needsPasskey) setConfirm(true);
      else setError(failure instanceof Error ? failure.message : "That did not work.");
    } finally {
      setBusy(false);
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (ready && written && !busy) void run();
  }

  return (
    <Dialog title={title} onClose={onClose}>
      <form className="grid gap-4" onSubmit={submit}>
        {children}
        <Field label="Reason" hint="Kept in the log. At least 5 characters.">
          <Input value={reason} onChange={(event) => setReason(event.target.value)} maxLength={500} required />
        </Field>
        {confirm && <Notice tone="good">Your sign-in is more than 15 minutes old. Confirm with your passkey.</Notice>}
        {error && <Notice>{error}</Notice>}
        <Button type="submit" variant={danger ? "destructive" : "primary"} disabled={!ready || !written || busy}>
          {busy ? "Working…" : confirm ? "Confirm with passkey" : action}
        </Button>
      </form>
    </Dialog>
  );
}
