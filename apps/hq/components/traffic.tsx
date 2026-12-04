"use client";

import { Loading } from "@/components/loading";
import { Panel, Stat, Table } from "@/components/ui";
import type { Traffic as Numbers } from "@/lib/api";
import { count, dollars, millis } from "@/lib/format";
import { useLoad } from "@/lib/use-load";

export function Traffic() {
  const { data, error, reload } = useLoad<Numbers>("/traffic");
  if (!data) return <Loading error={error} retry={reload} />;
  const tools = Object.entries(data.tools.tools ?? {});
  return (
    <>
      <Panel title="Models, last 24 hours">
        <Table head={["Model", "Provider", "Requests", "Failed", "Fell back", "95% within", "Cost"]} rows={data.models.length} empty="No requests in the last 24 hours.">
          {data.models.map((row) => (
            <tr key={`${row.model} ${row.provider}`}>
              <td className="font-mono">{row.model}</td>
              <td>{row.provider}</td>
              <td>{count(row.requests)}</td>
              <td className={row.failed ? "text-destructive" : undefined}>{count(row.failed)}</td>
              <td>{count(row.fell_back)}</td>
              <td>{millis(row.p95_ms)}</td>
              <td>{dollars(row.cost)}</td>
            </tr>
          ))}
        </Table>
      </Panel>
      <div className="grid gap-4 sm:grid-cols-2">
        <Stat label="Refused without a valid key" value={count(data.tools.unauthorized ?? 0)} note="Since this copy of the core started" />
        <Stat label="Turned away as busy" value={count(data.tools.busy ?? 0)} note="Since this copy of the core started" />
      </div>
      <Panel title="Tool calls on this copy of the core">
        <Table head={["Tool", "Calls", "Failed", "Average time"]} rows={tools.length} empty="No tool calls since it started.">
          {tools.map(([name, stats]) => (
            <tr key={name}>
              <td className="font-mono">{name}</td>
              <td>{count(stats.calls)}</td>
              <td className={stats.failures ? "text-destructive" : undefined}>{count(stats.failures)}</td>
              <td>{millis(stats.calls ? Math.round(stats.total_ms / stats.calls) : 0)}</td>
            </tr>
          ))}
        </Table>
      </Panel>
    </>
  );
}
