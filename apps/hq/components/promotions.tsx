"use client";

import { useState } from "react";

import { ChangeDialog } from "@/components/change-dialog";
import { Loading } from "@/components/loading";
import { useMe } from "@/components/me";
import { Badge, Button, Field, Input, Notice, Panel, Table, TextArea } from "@/components/ui";
import { hq, type Promotion } from "@/lib/api";
import { count, dollars, units, when } from "@/lib/format";
import { useLoad } from "@/lib/use-load";

const TONES = { open: "good", scheduled: "plain", paused: "warn", spent: "plain", ended: "plain" } as const;

/** A date typed in HQ (yyyy-mm-dd) as midnight UTC, so every member sees the same moment. */
const utc = (date: string) => (/^\d{4}-\d{2}-\d{2}$/.test(date) ? `${date}T00:00:00Z` : null);

function New({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [name, setName] = useState("Launch credit");
  const [message, setMessage] = useState("");
  const [amount, setAmount] = useState("15");
  const [members, setMembers] = useState("1000");
  const [ends, setEnds] = useState("2027-01-01");
  const [creditEnds, setCreditEnds] = useState("2027-01-01");
  const each = units(amount);
  const max = Number(members);
  const ready = name.trim().length > 0 && each !== null && each <= 100_000 && Number.isInteger(max) && max >= 1 && max <= 1_000_000 && utc(ends) !== null && (creditEnds === "" || utc(creditEnds) !== null);
  return (
    <ChangeDialog
      title="Credit for every member"
      action="Start"
      ready={ready}
      onClose={onClose}
      save={async (reason) => {
        await hq("/promotions", { name: name.trim(), message: message.trim(), amount: each, max_claims: max, ends_at: utc(ends), credit_ends_at: creditEnds ? utc(creditEnds) : null, reason });
        onDone();
      }}
    >
      <Field label="Name" hint="Members see it in their Bag">
        <Input value={name} onChange={(event) => setName(event.target.value)} maxLength={80} autoFocus />
      </Field>
      <Field label="Message" hint="Optional, up to 300 characters">
        <TextArea value={message} onChange={(event) => setMessage(event.target.value)} maxLength={300} />
      </Field>
      <Field label="Dollars for each member" hint="At most $100">
        <Input inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} />
      </Field>
      <Field label="Members at most" hint={each && max ? `Budget ${dollars(each * max)}; claiming stops when it is reached` : "1 to 1,000,000"}>
        <Input inputMode="numeric" value={members} onChange={(event) => setMembers(event.target.value)} />
      </Field>
      <Field label="Claim until (UTC)" hint="yyyy-mm-dd">
        <Input value={ends} onChange={(event) => setEnds(event.target.value)} placeholder="2027-01-01" />
      </Field>
      <Field label="Credit ends (UTC)" hint="What is left is taken back then; empty keeps it. It can move later, never earlier.">
        <Input value={creditEnds} onChange={(event) => setCreditEnds(event.target.value)} placeholder="2027-01-01" />
      </Field>
    </ChangeDialog>
  );
}

type Edit = { kind: "pause" | "resume" | "end" | "extend" | "budget"; promotion: Promotion };

function Change({ edit, owner, onClose, onDone }: { edit: Edit; owner: boolean; onClose: () => void; onDone: () => void }) {
  const { kind, promotion } = edit;
  const [date, setDate] = useState(promotion.credit_ends_at?.slice(0, 10) ?? "");
  const [members, setMembers] = useState(String(promotion.max_claims));
  const max = Number(members);
  const ready =
    kind === "extend" ? utc(date) !== null : kind === "budget" ? Number.isInteger(max) && max >= promotion.claims && (owner || max <= promotion.max_claims) : true;
  const titles = { pause: "Pause", resume: "Resume", end: "End claiming", extend: "Move the credit's end", budget: "Change how many members" };
  return (
    <ChangeDialog
      title={`${titles[kind]}: ${promotion.name}`}
      action={titles[kind]}
      danger={kind === "end"}
      ready={ready}
      onClose={onClose}
      save={async (reason) => {
        const body =
          kind === "pause" ? { paused: true } : kind === "resume" ? { paused: false } : kind === "end" ? { end: true } : kind === "extend" ? { credit_ends_at: utc(date) } : { max_claims: max };
        await hq(`/promotions/${promotion.id}`, { ...body, reason });
        onDone();
      }}
    >
      {kind === "end" && <p className="text-sm text-muted-foreground">No one else can claim it. Credit already given stays until its own end.</p>}
      {kind === "pause" && <p className="text-sm text-muted-foreground">Claiming stops until resumed. Credit already given is not touched.</p>}
      {kind === "extend" && (
        <Field label="Credit ends (UTC)" hint="Only later than now set: members were told the date">
          <Input value={date} onChange={(event) => setDate(event.target.value)} placeholder="2027-02-01" />
        </Field>
      )}
      {kind === "budget" && (
        <Field label="Members at most" hint={owner ? `At least ${count(promotion.claims)}, who already claimed` : "Only owners can raise it"}>
          <Input inputMode="numeric" value={members} onChange={(event) => setMembers(event.target.value)} />
        </Field>
      )}
    </ChangeDialog>
  );
}

export function Promotions() {
  const me = useMe();
  const { data, error, reload } = useLoad<{ promotions: Promotion[] }>("/promotions");
  const [making, setMaking] = useState(false);
  const [edit, setEdit] = useState<Edit>();
  const [done, setDone] = useState<string>();
  if (!data) return <Loading error={error} retry={reload} />;
  const list = data.promotions;
  const live = (item: Promotion) => item.state !== "ended";
  return (
    <>
      {done && <Notice tone="good">{done}</Notice>}
      <Panel title="Promotions" action={me.owner ? <Button size="sm" onClick={() => setMaking(true)}>New promotion</Button> : undefined}>
        <Table head={["", "Promotion", "Claimed", "Claim until", "Credit ends", ""]} rows={list.length} empty="No promotions yet.">
          {list.map((item) => (
            <tr key={item.id}>
              <td>
                <Badge tone={TONES[item.state]}>{item.state}</Badge>
              </td>
              <td>
                <div className="font-medium">
                  {item.name} · {dollars(item.amount)}
                </div>
                <div className="text-muted-foreground">
                  Budget {dollars(item.amount * item.max_claims)}
                  {item.taken_back ? ` · ${dollars(item.taken_back)} taken back` : ""}
                </div>
              </td>
              <td className="tabular-nums">
                {count(item.claims)} / {count(item.max_claims)}
                <div className="text-muted-foreground">{count(item.claims_today)} today</div>
              </td>
              <td>{when(item.ended_at ?? item.ends_at)}</td>
              <td>{item.credit_ends_at ? when(item.credit_ends_at) : "Kept"}</td>
              <td className="space-x-1 text-right whitespace-nowrap">
                {live(item) && (
                  <Button size="sm" variant="outline" onClick={() => setEdit({ kind: item.paused ? "resume" : "pause", promotion: item })}>
                    {item.paused ? "Resume" : "Pause"}
                  </Button>
                )}
                {live(item) && (
                  <Button size="sm" variant="outline" onClick={() => setEdit({ kind: "budget", promotion: item })}>
                    Members
                  </Button>
                )}
                {item.credit_ends_at && (
                  <Button size="sm" variant="outline" onClick={() => setEdit({ kind: "extend", promotion: item })}>
                    Extend
                  </Button>
                )}
                {live(item) && (
                  <Button size="sm" variant="outline" onClick={() => setEdit({ kind: "end", promotion: item })}>
                    End
                  </Button>
                )}
              </td>
            </tr>
          ))}
        </Table>
      </Panel>
      {making && (
        <New
          onClose={() => setMaking(false)}
          onDone={() => {
            setMaking(false);
            setDone("Started. Members claim it from their Bag.");
            reload();
          }}
        />
      )}
      {edit && (
        <Change
          edit={edit}
          owner={me.owner}
          onClose={() => setEdit(undefined)}
          onDone={() => {
            setEdit(undefined);
            setDone("Saved.");
            reload();
          }}
        />
      )}
    </>
  );
}
