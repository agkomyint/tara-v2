"use client";

import { useState, type FormEvent } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api, errorText } from "@/lib/api";

/** Approve a sign-in that a terminal or desktop app started. The person types or checks the code, then decides. */
export function DeviceForm({ initialCode, email }: { initialCode: string; email: string }) {
  const [code, setCode] = useState(initialCode);
  const [step, setStep] = useState<"code" | "confirm" | "approved" | "denied">("code");
  const [error, setError] = useState("");
  const userCode = code.replace(/[^a-z0-9]/gi, "").toUpperCase();

  async function run(action: () => Promise<unknown>, next: typeof step) {
    setError("");
    try {
      await action();
      setStep(next);
    } catch (problem) {
      setError(errorText(problem));
    }
  }
  function check(event: FormEvent) {
    event.preventDefault();
    void run(async () => {
      const { status } = await api.device.lookup(userCode);
      if (status !== "pending") throw new Error("This code was already used. Start again in the app.");
    }, "confirm");
  }

  if (step === "approved") return <p className="text-sm">Done. You can go back to the app.</p>;
  if (step === "denied") return <p className="text-sm">Refused. Nothing was signed in.</p>;
  return (
    <div className="space-y-4">
      {step === "code" ? (
        <form onSubmit={check} className="space-y-3">
          <Label htmlFor="code">Code shown in the app</Label>
          <Input id="code" value={code} onChange={(event) => setCode(event.target.value)} autoComplete="off" spellCheck={false} className="h-11 font-mono tracking-widest uppercase" />
          <Button type="submit" variant="accent" disabled={!userCode}>Continue</Button>
        </form>
      ) : (
        <>
          <p className="text-sm leading-6">
            An app showing <span className="font-mono">{userCode}</span> wants to use your account <strong>{email}</strong>. Approve only if you started this yourself.
          </p>
          <div className="flex gap-2">
            <Button variant="accent" onClick={() => run(() => api.device.approve(userCode), "approved")}>Approve</Button>
            <Button variant="outline" onClick={() => run(() => api.device.deny(userCode), "denied")}>Refuse</Button>
          </div>
        </>
      )}
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
    </div>
  );
}
