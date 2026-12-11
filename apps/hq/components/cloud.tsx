"use client";

import Link from "next/link";

import { Loading } from "@/components/loading";
import { Badge, Button, Notice, Panel, Stat, Table } from "@/components/ui";
import type { CloudKind, CloudView } from "@/lib/api";
import { count, when } from "@/lib/format";
import { useLoad } from "@/lib/use-load";

/** Fourteen small bars, one a day: how many were made. */
function Bars({ days }: { days: CloudKind["daily"] }) {
  const top = Math.max(1, ...days.map((d) => d.made));
  return (
    <div className="flex h-10 items-end gap-0.5" aria-label="Made each day, last 14 days">
      {days.map((d) => (
        <div key={d.day} title={`${d.day}: ${d.made}`} className="w-2 rounded-sm bg-primary/70" style={{ height: `${Math.max(6, (d.made / top) * 100)}%`, opacity: d.made ? 1 : 0.25 }} />
      ))}
    </div>
  );
}

/** What members run on the cloud: machines live now, who holds them, and what has gone off. */
export function Cloud() {
  const { data, error, reload } = useLoad<CloudView>("/cloud");
  if (!data) return <Loading error={error} retry={reload} />;
  const bad = data.alerts.filter((a) => a.severity === "bad").length;
  return (
    <>
      <div className="flex justify-end">
        <Button variant="outline" size="sm" onClick={reload}>Refresh</Button>
      </div>
      {data.alerts.length === 0 ? (
        <Notice tone="good">Nothing has gone off: no machine is stuck, past its end or unbilled.</Notice>
      ) : (
        <Panel title={`Gone off (${data.alerts.length}${bad ? `, ${bad} serious` : ""})`}>
          <Table head={["", "Where", "What", "How many", "Since"]} rows={data.alerts.length} empty="">
            {data.alerts.map((alert, index) => (
              <tr key={index}>
                <td>
                  <Badge tone={alert.severity === "bad" ? "bad" : "warn"}>{alert.severity === "bad" ? "Serious" : "Check"}</Badge>
                </td>
                <td className="font-medium">{alert.label}</td>
                <td>{alert.what}</td>
                <td>{count(alert.count)}</td>
                <td className="whitespace-nowrap text-sm text-muted-foreground">{alert.since ? when(alert.since) : "–"}</td>
              </tr>
            ))}
          </Table>
        </Panel>
      )}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {data.kinds.map((kind) => (
          <Stat
            key={kind.key}
            label={kind.label}
            value={count(kind.working)}
            note={`working now · ${count(kind.live)} held by ${count(kind.holders)} people · ${count(kind.new7d)} new this week`}
          />
        ))}
      </div>
      {data.kinds.map((kind) => (
        <Panel key={kind.key} title={kind.label}>
          <div className="grid gap-6 lg:grid-cols-3">
            <div>
              <p className="mb-2 text-xs text-muted-foreground">Made each day, last 14 days</p>
              <Bars days={kind.daily} />
              <p className="mt-4 mb-1 text-xs text-muted-foreground">By state, all time ({count(kind.total)})</p>
              <div className="flex flex-wrap gap-1">
                {kind.byStatus.length === 0 && <span className="text-sm text-muted-foreground">–</span>}
                {kind.byStatus.map((s) => (
                  <Badge key={s.status} tone={s.status === "failed" ? "bad" : "plain"}>
                    {s.status} {count(s.count)}
                  </Badge>
                ))}
              </div>
            </div>
            <div className="lg:col-span-2">
              <Table head={["Holds the most now", "Count"]} rows={kind.top.length} empty="Nobody holds any.">
                {kind.top.map((row) => (
                  <tr key={row.account}>
                    <td>
                      {row.email !== null ? (
                        <Link className="underline-offset-4 hover:underline" href={`/accounts/${row.account}`}>
                          {row.name || row.email}
                        </Link>
                      ) : (
                        <span className="text-muted-foreground">Member</span>
                      )}
                    </td>
                    <td>{count(row.count)}</td>
                  </tr>
                ))}
              </Table>
            </div>
          </div>
        </Panel>
      ))}
    </>
  );
}
