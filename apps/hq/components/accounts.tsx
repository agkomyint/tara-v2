"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";

import { Loading } from "@/components/loading";
import { Badge, Button, Input, Panel, Table } from "@/components/ui";
import type { Account } from "@/lib/api";
import { dollars, when } from "@/lib/format";
import { useLoad } from "@/lib/use-load";

export function Accounts() {
  const [typed, setTyped] = useState("");
  const [query, setQuery] = useState("");
  const { data, error, reload } = useLoad<{ accounts: Account[] }>(`/accounts?${new URLSearchParams({ q: query })}`);

  function search(event: FormEvent) {
    event.preventDefault();
    setQuery(typed.trim());
  }

  return (
    <>
      <form onSubmit={search} className="flex max-w-md gap-2">
        <Input value={typed} onChange={(event) => setTyped(event.target.value)} aria-label="Search accounts" placeholder="Email, name or account id" maxLength={100} />
        <Button type="submit" variant="outline">
          Search
        </Button>
      </form>
      {!data ? (
        <Loading error={error} retry={reload} />
      ) : (
        <Panel title={query ? "Matches" : "Newest accounts"}>
          <Table head={["Person", "Paid credit", "State", "Joined"]} rows={data.accounts.length} empty="No accounts match.">
            {data.accounts.map((account) => (
              <tr key={account.id}>
                <td>
                  <Link href={`/accounts/${account.id}`} className="font-medium underline-offset-4 hover:underline">
                    {account.name}
                  </Link>
                  <p className="text-muted-foreground">{account.email}</p>
                </td>
                <td>{dollars(account.paid)}</td>
                <td>{account.active ? <Badge tone="good">On</Badge> : <Badge tone="bad">Off</Badge>}</td>
                <td className="whitespace-nowrap">{when(account.created_at)}</td>
              </tr>
            ))}
          </Table>
        </Panel>
      )}
    </>
  );
}
