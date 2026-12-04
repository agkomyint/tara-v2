"use client";

import { Loading } from "@/components/loading";
import { Empty, Stat } from "@/components/ui";
import type { Overview as Numbers } from "@/lib/api";
import { count, dollars, millis } from "@/lib/format";
import { useLoad } from "@/lib/use-load";

export function Overview() {
  const { data, error, reload } = useLoad<Numbers>("/overview");
  if (!data) return <Loading error={error} retry={reload} />;
  const { accounts, day, paid_outstanding } = data;
  if (!accounts && !day) return <Empty>Your role has no numbers to show here.</Empty>;
  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
      {accounts && (
        <>
          <Stat label="Accounts" value={count(accounts.total)} note={`${count(accounts.new_7d)} new in 7 days`} />
          <Stat label="Turned off" value={count(accounts.off)} />
          <Stat label="Paid credit not yet spent" value={dollars(paid_outstanding ?? 0)} />
        </>
      )}
      {day && (
        <>
          <Stat label="Requests, 24 hours" value={count(day.requests)} note={`${count(day.failed)} failed`} />
          <Stat label="Spend, 24 hours" value={dollars(day.spend)} />
          <Stat label="Slowest 5% take over" value={day.requests ? millis(day.p95_ms) : "—"} note={`${count(day.open_holds)} credit holds open`} />
        </>
      )}
    </div>
  );
}
