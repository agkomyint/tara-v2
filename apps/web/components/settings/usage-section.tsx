"use client";

import { useEffect, useState } from "react";

import { SectionHeading } from "@/components/settings/section-heading";
import { errorText } from "@/lib/api";
import { coreApi, dollars, type Balance } from "@/lib/core";

const resetNote = (seconds: number | null) => {
  if (!seconds) return "The week starts with your first use.";
  const days = Math.ceil(seconds / 86_400);
  return `Resets within ${days} ${days === 1 ? "day" : "days"}.`;
};

export function UsageSection() {
  const [balance, setBalance] = useState<Balance>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    coreApi().wallet().then(setBalance, (problem) => setError(errorText(problem)));
  }, []);

  const rows = [
    {
      name: "Free weekly",
      note: `AI in Tara apps, spent first. ${balance ? resetNote(balance.free_resets_in) : ""}`,
      value: balance && `${dollars(balance.free)} of ${dollars(balance.free_limit)}`,
    },
    {
      name: "Paid credit",
      note: "From a distributor, voucher, payment or the Shop. Works for everything, including API keys.",
      value: balance && dollars(balance.paid),
    },
  ];

  return <section aria-label="Usage" className="space-y-5">
    <SectionHeading title="Usage" description="One credit across Tara." />
    <ul className="divide-y divide-border rounded-xl border border-border">
      {rows.map((row) => <li key={row.name} className="flex items-start justify-between gap-4 p-4">
        <div><p className="text-sm font-medium">{row.name}</p><p className="mt-1 text-sm text-muted-foreground">{row.note}</p></div>
        <span className="text-sm font-medium whitespace-nowrap tabular-nums">{row.value ?? "—"}</span>
      </li>)}
    </ul>
    {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
  </section>;
}
