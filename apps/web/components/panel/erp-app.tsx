"use client";

/** ERP: small-business sales, inventory and suppliers on your own database.
 * BYOD Postgres via {{secret.ERP_DB}} or local sqlite file. Scoped gateway keys per business. */
import { useCallback, useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { errorText } from "@/lib/api";
import { appsClient } from "@/lib/orbit/apps-client";
import { useAct } from "@/components/panel/use-act";

const DEFAULT_DB = "sqlite:.data/erp/demo.db";

type Item = { sku: string; name: string; qty: number; priceCents: number };
type Sale = { id: string; customer: string; sku: string; qty: number; totalCents: number };
type Supplier = { id: string; name: string; contact: string };
type Po = { id: string; supplierId: string; status: string; totalCents: number };

export function ErpApp() {
  const [db, setDb] = useState(DEFAULT_DB);
  const [status, setStatus] = useState<unknown>(null);
  const [items, setItems] = useState<Item[]>([]);
  const [sales, setSales] = useState<Sale[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [pos, setPos] = useState<Po[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string>();
  const { busy, problem, act } = useAct(() => {});

  const refresh = useCallback(async (dbUrl: string) => {
    setError(undefined);
    setLoaded(true);
    try {
      const s = (await appsClient.run("erp", "status", { db: dbUrl }, { key: crypto.randomUUID() })).result;
      setStatus(s);
      const get = async (action: string) =>
        (await appsClient.run("erp", action, { db: dbUrl }, { key: crypto.randomUUID() })).result as Record<string, unknown>;
      const [it, sa, su, po] = await Promise.all([
        get("inventory_list").catch(() => null),
        get("sale_list").catch(() => null),
        get("supplier_list").catch(() => null),
        get("po_list").catch(() => null),
      ]);
      if (it && Array.isArray((it as { items?: unknown }).items)) setItems((it as { items: Item[] }).items);
      if (sa && Array.isArray((sa as { sales?: unknown }).sales)) setSales((sa as { sales: Sale[] }).sales);
      if (su && Array.isArray((su as { suppliers?: unknown }).suppliers)) setSuppliers((su as { suppliers: Supplier[] }).suppliers);
      if (po && Array.isArray((po as { pos?: unknown }).pos)) setPos((po as { pos: Po[] }).pos);
    } catch (e) {
      setError(errorText(e));
    }
  }, []);

  // Loads on button press, so no setState inside an effect.

  return (
    <ScrollArea className="min-h-0 flex-1">
      <div className="space-y-4 p-4">
        <div className="space-y-2">
          <label className="block text-sm font-medium">Database</label>
          <p className="text-xs text-muted-foreground">
            <code>sqlite:.data/erp/demo.db</code> for local dev, or <code>{"{{secret.ERP_DB}}"}</code> for BYOD Postgres.
            Scoped keys: <code>orbits.erp.*</code> per business.
          </p>
          <div className="flex gap-2">
            <Input value={db} onChange={(e) => setDb(e.target.value)} className="font-mono text-xs" />
            <Button variant="accent" disabled={busy} onClick={() => void act(() => refresh(db))}>Load</Button>
          </div>
        </div>
        {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
        {problem ? <p role="alert" className="text-sm text-destructive">{problem}</p> : null}
        {!loaded ? <p className="text-sm text-muted-foreground">Press Load to read the database, Init tables on first run.</p> : null}
        <div className="flex flex-wrap gap-2">
          <Button
            variant="accent"
            disabled={busy}
            onClick={() =>
              void act(async () => {
                await appsClient.run("erp", "init", { db }, { yes: true, key: crypto.randomUUID() });
                await refresh(db);
              })
            }
          >
            Init tables
          </Button>
        </div>
        <pre className="overflow-x-auto rounded-lg bg-muted p-3 text-xs">{JSON.stringify(status ?? "—", null, 2)}</pre>
        <section className="space-y-2">
          <h3 className="text-sm font-semibold">Inventory ({items.length})</h3>
          {items.slice(0, 20).map((it) => <p key={it.sku} className="text-xs">{it.sku} — {it.name} × {it.qty} ({it.priceCents}c)</p>)}
        </section>
        <section className="space-y-2">
          <h3 className="text-sm font-semibold">Sales ({sales.length})</h3>
          {sales.slice(0, 20).map((s) => <p key={s.id} className="text-xs">{s.customer} bought {s.qty}× {s.sku} for {s.totalCents}c</p>)}
        </section>
        <section className="space-y-2">
          <h3 className="text-sm font-semibold">Suppliers ({suppliers.length})</h3>
          {suppliers.slice(0, 20).map((s) => <p key={s.id} className="text-xs">{s.name} — {s.contact}</p>)}
        </section>
        <section className="space-y-2">
          <h3 className="text-sm font-semibold">Purchase orders ({pos.length})</h3>
          {pos.slice(0, 20).map((p) => <p key={p.id} className="text-xs">{p.id.slice(0, 8)} — {p.supplierId.slice(0, 8)} — {p.status} — {p.totalCents}c</p>)}
        </section>
        <p className="text-xs text-muted-foreground">Writes ask first in chat and need <code>tara-confirm: yes</code> on API. Full forms live in Tara chat.</p>
      </div>
    </ScrollArea>
  );
}
