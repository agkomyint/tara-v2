"use client";

import Link from "next/link";
import { useState } from "react";

import { ChangeDialog } from "@/components/change-dialog";
import { Loading } from "@/components/loading";
import { Badge, Button, Field, Input, Notice, Panel, Table } from "@/components/ui";
import { hq, type DistributorBoard } from "@/lib/api";
import { dollars, when } from "@/lib/format";
import { useLoad } from "@/lib/use-load";

type Application = DistributorBoard["applications"][number];
type Purchase = DistributorBoard["purchases"][number];
type Seller = DistributorBoard["distributors"][number];

type Acting =
  | { kind: "application"; approve: boolean; item: Application }
  | { kind: "purchase"; approve: boolean; item: Purchase }
  | { kind: "seller"; item: Seller };

const percent = (bps: number) => `${(bps / 100).toFixed(bps % 100 ? 2 : 0)}%`;

function Who({ account, name, email }: { account: string; name: string; email: string | null }) {
  return email !== null ? (
    <Link className="underline-offset-4 hover:underline" href={`/accounts/${account}`}>
      <div className="font-medium">{name}</div>
      <div className="text-xs text-muted-foreground">{email}</div>
    </Link>
  ) : (
    <div className="font-medium">{name}</div>
  );
}

export function Distributors() {
  const { data, error, reload } = useLoad<DistributorBoard>("/distributors");
  const [acting, setActing] = useState<Acting>();
  const [done, setDone] = useState<string>();
  const [discount, setDiscount] = useState("5");
  const [note, setNote] = useState("");
  const [active, setActive] = useState(true);

  if (!data) return <Loading error={error} retry={reload} />;
  const max = data.maxDiscountBps / 100;
  const bps = Math.round(Number(discount) * 100);
  const bpsOk = Number.isFinite(bps) && bps >= 0 && bps <= data.maxDiscountBps;
  const pendingApps = data.applications.filter((a) => a.status === "pending");
  const pendingBuys = data.purchases.filter((p) => p.status === "pending");

  function open(next: Acting) {
    setNote("");
    if (next.kind === "seller") {
      setDiscount(String(next.item.discountBps / 100));
      setActive(next.item.active);
    } else setDiscount(String(max));
    setActing(next);
  }

  return (
    <>
      {done && <Notice tone="good">{done}</Notice>}
      <Panel title={`Applications${pendingApps.length ? ` (${pendingApps.length} waiting)` : ""}`}>
        <Table head={["Who", "Business", "Contact", "Sent", ""]} rows={data.applications.length} empty="Nobody has applied.">
          {data.applications.map((item) => (
            <tr key={item.id}>
              <td>
                <Who account={item.account} name={item.name} email={item.email} />
              </td>
              <td>
                <div className="max-w-md whitespace-pre-wrap text-sm">{item.business}</div>
                {item.volume && <div className="text-xs text-muted-foreground">Expects {item.volume}</div>}
              </td>
              <td className="text-sm">{item.contact}</td>
              <td className="whitespace-nowrap text-sm text-muted-foreground">{when(item.created)}</td>
              <td className="whitespace-nowrap text-right">
                {item.status === "pending" ? (
                  <>
                    <Button size="sm" variant="outline" className="ml-1" onClick={() => open({ kind: "application", approve: false, item })}>
                      Reject
                    </Button>
                    <Button size="sm" className="ml-1" onClick={() => open({ kind: "application", approve: true, item })}>
                      Approve
                    </Button>
                  </>
                ) : (
                  <Badge tone={item.status === "approved" ? "good" : "plain"}>{item.status}</Badge>
                )}
              </td>
            </tr>
          ))}
        </Table>
      </Panel>

      <Panel title={`Stock purchases${pendingBuys.length ? ` (${pendingBuys.length} waiting)` : ""}`}>
        <p className="mb-3 text-sm text-muted-foreground">
          Approve only once the payment is in the account it names. Approving adds the stock at once; one payment reference pays once.
        </p>
        <Table head={["Distributor", "Stock", "They pay", "Payment", "Sent", ""]} rows={data.purchases.length} empty="No purchases yet.">
          {data.purchases.map((item) => (
            <tr key={item.id}>
              <td className="font-medium">{item.name}</td>
              <td>{dollars(item.amount)}</td>
              <td>
                {dollars(item.price)} <span className="text-xs text-muted-foreground">({percent(item.discountBps)} off)</span>
              </td>
              <td className="text-sm">
                <div>{item.method}</div>
                <div className="font-mono text-xs text-muted-foreground">{item.reference}</div>
              </td>
              <td className="whitespace-nowrap text-sm text-muted-foreground">{when(item.created)}</td>
              <td className="whitespace-nowrap text-right">
                {item.status === "pending" ? (
                  <>
                    <Button size="sm" variant="outline" className="ml-1" onClick={() => open({ kind: "purchase", approve: false, item })}>
                      Reject
                    </Button>
                    <Button size="sm" className="ml-1" onClick={() => open({ kind: "purchase", approve: true, item })}>
                      Payment seen
                    </Button>
                  </>
                ) : (
                  <Badge tone={item.status === "approved" ? "good" : "plain"}>{item.status}</Badge>
                )}
              </td>
            </tr>
          ))}
        </Table>
      </Panel>

      <Panel title="Distributors">
        <Table head={["Who", "Discount", "Stock left", "Bought", "Sent", "Vouchers", ""]} rows={data.distributors.length} empty="No distributors yet.">
          {data.distributors.map((item) => (
            <tr key={item.account}>
              <td>
                <Who account={item.account} name={item.name} email={item.email} />
              </td>
              <td>{percent(item.discountBps)}</td>
              <td>{dollars(item.stock)}</td>
              <td>{dollars(item.bought)}</td>
              <td>{dollars(item.sent)}</td>
              <td className="text-sm">
                {dollars(item.redeemed)} used
                <div className="text-xs text-muted-foreground">{dollars(item.inVouchers)} unused</div>
              </td>
              <td className="whitespace-nowrap text-right">
                {!item.active && <Badge tone="bad">Paused</Badge>}
                <Button size="sm" variant="outline" className="ml-1" onClick={() => open({ kind: "seller", item })}>
                  Change
                </Button>
              </td>
            </tr>
          ))}
        </Table>
      </Panel>

      {acting && (
        <ChangeDialog
          title={
            acting.kind === "application"
              ? `${acting.approve ? "Approve" : "Reject"} ${acting.item.name}`
              : acting.kind === "purchase"
                ? `${acting.approve ? "Add" : "Reject"} ${dollars(acting.item.amount)} of stock for ${acting.item.name}`
                : `Change ${acting.item.name}`
          }
          action={acting.kind === "seller" ? "Save" : acting.approve ? "Approve" : "Reject"}
          danger={acting.kind !== "seller" && !acting.approve}
          ready={acting.kind === "purchase" || (acting.kind === "application" && !acting.approve) || bpsOk}
          onClose={() => setActing(undefined)}
          save={async (reason) => {
            if (acting.kind === "seller") {
              await hq(`/distributors/${acting.item.account}`, { discount_bps: bps, active, reason });
              setDone("Saved.");
            } else {
              const path = acting.kind === "application" ? "applications" : "purchases";
              await hq(`/distributors/${path}/${acting.item.id}`, { approve: acting.approve, discount_bps: bps, note: note.trim(), reason });
              setDone(acting.approve ? (acting.kind === "purchase" ? "Stock added." : "Approved.") : "Rejected.");
            }
            setActing(undefined);
            reload();
          }}
        >
          {(acting.kind === "seller" || (acting.kind === "application" && acting.approve)) && (
            <Field label="Discount (%)" hint={`What they pay below face value, at most ${max}%.`}>
              <Input inputMode="decimal" value={discount} onChange={(event) => setDiscount(event.target.value)} />
            </Field>
          )}
          {acting.kind === "seller" && (
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={active} onChange={(event) => setActive(event.target.checked)} />
              Active (a paused distributor cannot buy, send or make vouchers; their vouchers still work)
            </label>
          )}
          {acting.kind === "purchase" && acting.approve && (
            <p className="text-sm text-muted-foreground">
              Check that {dollars(acting.item.price)} arrived by {acting.item.method}, reference {acting.item.reference}.
            </p>
          )}
          {acting.kind !== "seller" && (
            <Field label="Note to them" hint="Optional. They see it.">
              <Input value={note} maxLength={500} onChange={(event) => setNote(event.target.value)} />
            </Field>
          )}
        </ChangeDialog>
      )}
    </>
  );
}
