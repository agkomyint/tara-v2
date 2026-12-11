"use client";

import Link from "next/link";
import { useState } from "react";

import { ChangeDialog } from "@/components/change-dialog";
import { Loading } from "@/components/loading";
import { Badge, Button, Notice, Panel, Table } from "@/components/ui";
import { hq, type Flagged } from "@/lib/api";
import { when } from "@/lib/format";
import { useLoad } from "@/lib/use-load";

type Action = "hide" | "restore" | "clear";

const ACTIONS: Record<Action, { label: string; title: string; says: string; danger?: boolean }> = {
  hide: { label: "Hide", title: "Hide", says: "Members stop seeing it. The writer cannot bring it back by editing.", danger: true },
  restore: { label: "Restore", title: "Restore", says: "Members see it again, and the reports so far no longer count." },
  clear: { label: "Keep", title: "Keep and clear the reports on", says: "It stays up, and the reports so far no longer count." },
};

export function Moderation() {
  const [show, setShow] = useState<"reported" | "hidden">("reported");
  const { data, error, reload } = useLoad<{ items: Flagged[] }>(`/moderation?show=${show}`);
  const [acting, setActing] = useState<{ item: Flagged; action: Action }>();
  const [done, setDone] = useState<string>();
  const act = acting && ACTIONS[acting.action];
  return (
    <>
      {done && <Notice tone="good">{done}</Notice>}
      <Panel
        title="Moderation"
        action={
          <div className="flex gap-1">
            {(["reported", "hidden"] as const).map((option) => (
              <Button key={option} size="sm" variant={show === option ? "primary" : "outline"} onClick={() => setShow(option)}>
                {option === "reported" ? "Reported" : "Hidden"}
              </Button>
            ))}
          </div>
        }
      >
        {!data ? (
          <Loading error={error} retry={reload} />
        ) : (
          <Table head={["", "What", "By", "Reports", ""]} rows={data.items.length} empty={show === "reported" ? "Nothing is reported." : "Nothing is hidden."}>
            {data.items.map((item) => (
              <tr key={item.id}>
                <td>
                  <Badge tone={item.status === "hidden" ? "bad" : "warn"}>{item.kind === "review" ? "Review" : "Project"}</Badge>
                </td>
                <td>
                  <div className="font-medium">{item.title}</div>
                  <div className="max-w-lg text-muted-foreground line-clamp-3">{item.text}</div>
                  {item.url && <div className="max-w-lg truncate text-xs text-muted-foreground">{item.url}</div>}
                  <div className="text-xs text-muted-foreground">Changed {when(item.updated)}</div>
                </td>
                <td>
                  {item.author.email !== undefined ? (
                    <Link className="underline-offset-4 hover:underline" href={`/accounts/${item.author.id}`}>
                      {item.author.name || item.author.email || "Member"}
                    </Link>
                  ) : (
                    <span className="text-muted-foreground">Member</span>
                  )}
                </td>
                <td>
                  <div>{item.reports}</div>
                  {item.reasons.slice(0, 3).map((reason, index) => (
                    <div key={index} className="max-w-xs truncate text-xs text-muted-foreground">
                      “{reason}”
                    </div>
                  ))}
                </td>
                <td className="whitespace-nowrap text-right">
                  {(item.status === "live" ? (["clear", "hide"] as const) : (["restore"] as const)).map((action) => (
                    <Button key={action} size="sm" variant="outline" className="ml-1" onClick={() => setActing({ item, action })}>
                      {ACTIONS[action].label}
                    </Button>
                  ))}
                </td>
              </tr>
            ))}
          </Table>
        )}
      </Panel>
      {acting && act && (
        <ChangeDialog
          title={`${act.title} “${acting.item.title}”`}
          action={act.label}
          danger={act.danger}
          onClose={() => setActing(undefined)}
          save={async (reason) => {
            await hq(`/moderation/${acting.item.kind}/${acting.item.id}/${acting.action}`, { reason });
            setActing(undefined);
            setDone(acting.action === "hide" ? "Hidden." : acting.action === "restore" ? "Restored." : "Kept; its reports are cleared.");
            reload();
          }}
        >
          <p className="text-sm text-muted-foreground">{act.says}</p>
        </ChangeDialog>
      )}
    </>
  );
}
