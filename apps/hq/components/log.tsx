"use client";

import { useState } from "react";

import { Loading } from "@/components/loading";
import { useMe } from "@/components/me";
import { Button, Panel, Table } from "@/components/ui";
import type { AuditEntry } from "@/lib/api";
import { when } from "@/lib/format";
import { useLoad } from "@/lib/use-load";

const PAGE = 100;

export function Log() {
  const me = useMe();
  const [before, setBefore] = useState<number>();
  const { data, error, reload } = useLoad<{ entries: AuditEntry[] }>(before === undefined ? "/audit" : `/audit?before=${before}`);
  if (!data) return <Loading error={error} retry={reload} />;
  const last = data.entries.at(-1);
  return (
    <>
      <Panel title={me.can("audit.all") ? "Everything changed in HQ" : "Money changed in HQ"}>
        <Table head={["When", "Who", "What", "On", "Reason", "Detail"]} rows={data.entries.length} empty="Nothing has been recorded.">
          {data.entries.map((entry) => (
            <tr key={entry.id} className="align-top">
              <td className="whitespace-nowrap">{when(entry.at)}</td>
              <td>
                {entry.actor}
                <p className="text-muted-foreground">{entry.role}</p>
              </td>
              <td className="font-mono whitespace-nowrap">{entry.action}</td>
              <td className="max-w-48 break-all">{entry.target}</td>
              <td className="max-w-64">{entry.reason}</td>
              <td>
                <details>
                  <summary className="cursor-pointer text-muted-foreground">Show</summary>
                  <pre className="mt-2 max-w-80 overflow-x-auto font-mono text-[11px]">
                    {JSON.stringify({ before: entry.before, after: entry.after, request_id: entry.request_id, address: entry.address }, null, 2)}
                  </pre>
                </details>
              </td>
            </tr>
          ))}
        </Table>
      </Panel>
      <div className="flex gap-2">
        {before !== undefined && (
          <Button variant="outline" size="sm" onClick={() => setBefore(undefined)}>
            Newest
          </Button>
        )}
        {data.entries.length === PAGE && last && (
          <Button variant="outline" size="sm" onClick={() => setBefore(last.id)}>
            Older
          </Button>
        )}
      </div>
    </>
  );
}
