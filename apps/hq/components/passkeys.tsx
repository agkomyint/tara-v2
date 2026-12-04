"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";

import { Loading } from "@/components/loading";
import { Button, Input, Notice, Panel, Table } from "@/components/ui";
import { addAnotherPasskey, listPasskeys, removePasskey, signIn, type Passkey } from "@/lib/auth";
import { when } from "@/lib/format";

export function Passkeys() {
  const [keys, setKeys] = useState<Passkey[]>();
  const [loadError, setLoadError] = useState<string>();
  const [error, setError] = useState<string>();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(
    () =>
      listPasskeys().then(
        (list) => {
          setKeys(list);
          setLoadError(undefined);
        },
        (failure: Error) => setLoadError(failure.message),
      ),
    [],
  );
  useEffect(() => {
    void load();
  }, [load]);

  async function run(change: () => Promise<void>) {
    setBusy(true);
    setError(undefined);
    try {
      await change();
      await load();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "That did not work.");
    } finally {
      setBusy(false);
    }
  }

  function add(event: FormEvent) {
    event.preventDefault();
    void run(async () => {
      await addAnotherPasskey(name.trim() || "Second passkey");
      setName("");
    });
  }

  if (!keys) return <Loading error={loadError} retry={() => void load()} />;
  return (
    <>
      {keys.length < 2 && <Notice>Add a second passkey, on another device. If you lose your only one, an owner has to make you a new link.</Notice>}
      {error && (
        <div className="flex flex-wrap items-center gap-2">
          <Notice>{error}</Notice>
          {error.startsWith("Confirm") && (
            <Button size="sm" variant="outline" onClick={() => void run(signIn)}>
              Confirm with passkey
            </Button>
          )}
        </div>
      )}
      <Panel title="Your passkeys">
        <Table head={["Name", "Added", ""]} rows={keys.length} empty="No passkeys.">
          {keys.map((key) => (
            <tr key={key.id}>
              <td className="font-medium">{key.name || "Passkey"}</td>
              <td>{key.createdAt ? when(key.createdAt) : "—"}</td>
              <td className="text-right">
                <Button variant="ghost" size="sm" className="text-destructive" disabled={busy || keys.length < 2} onClick={() => void run(() => removePasskey(key.id))}>
                  Remove
                </Button>
              </td>
            </tr>
          ))}
        </Table>
      </Panel>
      <form onSubmit={add} className="flex max-w-md gap-2">
        <Input value={name} onChange={(event) => setName(event.target.value)} aria-label="Name for the new passkey" placeholder="Name, like Phone or Security key" maxLength={60} />
        <Button type="submit" disabled={busy}>
          Add passkey
        </Button>
      </form>
    </>
  );
}
