"use client";

import { useState } from "react";

import { ChangeDialog } from "@/components/change-dialog";
import { Loading } from "@/components/loading";
import { useMe } from "@/components/me";
import { Badge, Button, Dialog, Field, Input, Notice, Panel, Table } from "@/components/ui";
import { hq, type Invite, type Permission, type Role, type Roles, type StaffMember } from "@/lib/api";
import { useLoad } from "@/lib/use-load";

function Check({ label, hint, ...props }: { label: string; hint?: string; checked: boolean; onChange: () => void }) {
  return (
    <label className="flex items-center gap-2 text-xs">
      <input type="checkbox" className="size-4 accent-accent" {...props} />
      {label}
      {hint && <span className="text-muted-foreground">{hint}</span>}
    </label>
  );
}

const toggle = <T,>(list: T[], value: T) => (list.includes(value) ? list.filter((item) => item !== value) : [...list, value]);

function EditPerson({ person, roles, onClose, onSaved }: { person?: StaffMember; roles: Role[]; onClose: () => void; onSaved: (invite: Invite | null) => void }) {
  const me = useMe();
  const [email, setEmail] = useState(person?.email ?? "");
  const [owner, setOwner] = useState(person?.owner ?? false);
  const [held, setHeld] = useState<string[]>(() => roles.filter((role) => person?.roles.includes(role.id)).map((role) => role.id));
  const [newLink, setNewLink] = useState(false);
  return (
    <ChangeDialog
      title={person ? `Access for ${person.email}` : "Invite someone"}
      action={person ? "Save access" : "Invite"}
      ready={/^\S+@\S+\.\S+$/.test(email.trim())}
      onClose={onClose}
      save={async (reason) => {
        const result = await hq<{ invite: Invite | null }>("/staff", { email: email.trim(), owner, roles: held, new_link: newLink, reason });
        onSaved(result.invite);
      }}
    >
      {!person && (
        <Field label="Work email">
          <Input type="email" value={email} onChange={(event) => setEmail(event.target.value)} maxLength={200} autoFocus required />
        </Field>
      )}
      <fieldset className="grid gap-2">
        <legend className="mb-2 text-xs font-medium">Roles</legend>
        {me.owner && <Check label="Owner" hint="Everything, including roles" checked={owner} onChange={() => setOwner(!owner)} />}
        {roles.map((role) => (
          <Check key={role.id} label={role.name} checked={held.includes(role.id)} onChange={() => setHeld(toggle(held, role.id))} />
        ))}
      </fieldset>
      {person?.enrolled && <Check label="Make a new passkey link" hint="Their old passkeys stop working when it is used" checked={newLink} onChange={() => setNewLink(!newLink)} />}
    </ChangeDialog>
  );
}

function EditRole({ role, permissions, onClose, onSaved }: { role?: Role; permissions: Roles["permissions"]; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState(role?.name ?? "");
  const [held, setHeld] = useState<Permission[]>(role?.permissions ?? []);
  const [archived, setArchived] = useState(false);
  return (
    <ChangeDialog
      title={role ? `Role: ${role.name}` : "New role"}
      action={archived ? "Archive role" : "Save role"}
      danger={archived}
      ready={name.trim().length > 0}
      onClose={onClose}
      save={async (reason) => {
        await hq("/roles", { id: role?.id, name: name.trim(), permissions: held, archived, reason });
        onSaved();
      }}
    >
      <Field label="Name">
        <Input value={name} onChange={(event) => setName(event.target.value)} maxLength={40} required />
      </Field>
      <fieldset className="grid gap-2">
        <legend className="mb-2 text-xs font-medium">May</legend>
        {permissions.map((permission) => (
          <Check
            key={permission.key}
            label={permission.label}
            hint={permission.sensitive ? "Sensitive" : undefined}
            checked={held.includes(permission.key)}
            onChange={() => setHeld(toggle(held, permission.key))}
          />
        ))}
      </fieldset>
      {role && <Check label="Archive this role" hint="It stops giving anything" checked={archived} onChange={() => setArchived(!archived)} />}
    </ChangeDialog>
  );
}

function InviteLink({ invite, onClose }: { invite: Invite; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  return (
    <Dialog title="Passkey link" onClose={onClose}>
      <p className="text-xs text-muted-foreground">
        Send this to {invite.email} yourself, privately. It works once, for {invite.expires_in_minutes} minutes, and is not shown again.
      </p>
      <p className="rounded-md bg-secondary p-3 font-mono text-[11px] break-all select-all">{invite.link}</p>
      <Button onClick={() => void navigator.clipboard.writeText(invite.link).then(() => setCopied(true))}>{copied ? "Copied" : "Copy link"}</Button>
    </Dialog>
  );
}

type Open = { kind: "person"; person?: StaffMember } | { kind: "role"; role?: Role } | { kind: "remove"; email: string };

export function Staff() {
  const me = useMe();
  const staff = useLoad<{ staff: StaffMember[] }>("/staff");
  const roles = useLoad<Roles>("/roles");
  const [open, setOpen] = useState<Open>();
  const [invite, setInvite] = useState<Invite>();
  const [done, setDone] = useState<string>();

  if (!staff.data || !roles.data) {
    const retry = () => {
      staff.reload();
      roles.reload();
    };
    return <Loading error={staff.error ?? roles.error} retry={retry} />;
  }
  const names = new Map(roles.data.roles.map((role) => [role.id, role.name]));
  const labels = new Map(roles.data.permissions.map((permission) => [permission.key, permission.label]));
  const close = () => setOpen(undefined);
  const saved = (message: string) => {
    close();
    setDone(message);
    staff.reload();
    roles.reload();
  };

  return (
    <>
      {done && <Notice tone="good">{done}</Notice>}
      <Panel
        title="People"
        action={
          <Button size="sm" onClick={() => setOpen({ kind: "person" })}>
            Invite
          </Button>
        }
      >
        <Table head={["Person", "Roles", "Sign-in", ""]} rows={staff.data.staff.length} empty="No staff.">
          {staff.data.staff.map((person) => (
            <tr key={person.email}>
              <td className="font-medium">{person.email}</td>
              <td>
                <span className="flex flex-wrap gap-1">
                  {person.owner && <Badge tone="warn">Owner</Badge>}
                  {person.roles.map((id) => names.has(id) && <Badge key={id}>{names.get(id)}</Badge>)}
                </span>
              </td>
              <td>
                {!person.active ? (
                  <Badge tone="bad">Removed</Badge>
                ) : !person.enrolled ? (
                  <Badge tone="warn">Not signed in yet</Badge>
                ) : (
                  <Badge tone={person.passkeys > 1 ? "good" : "warn"}>{person.passkeys === 1 ? "1 passkey" : `${person.passkeys} passkeys`}</Badge>
                )}
              </td>
              <td className="text-right whitespace-nowrap">
                {person.email !== me.email && (
                  <>
                    <Button variant="ghost" size="sm" onClick={() => setOpen({ kind: "person", person })}>
                      {person.active ? "Change" : "Add back"}
                    </Button>
                    {person.active && (
                      <Button variant="ghost" size="sm" className="text-destructive" onClick={() => setOpen({ kind: "remove", email: person.email })}>
                        Remove
                      </Button>
                    )}
                  </>
                )}
              </td>
            </tr>
          ))}
        </Table>
      </Panel>

      <Panel
        title="Roles"
        action={
          me.owner && (
            <Button size="sm" variant="outline" onClick={() => setOpen({ kind: "role" })}>
              New role
            </Button>
          )
        }
      >
        <Table head={["Role", "May", ""]} rows={roles.data.roles.length} empty="No roles yet.">
          {roles.data.roles.map((role) => (
            <tr key={role.id}>
              <td className="font-medium whitespace-nowrap">{role.name}</td>
              <td className="text-muted-foreground">{role.permissions.map((key) => labels.get(key) ?? key).join(", ") || "Sign in only"}</td>
              <td className="text-right">
                {me.owner && (
                  <Button variant="ghost" size="sm" onClick={() => setOpen({ kind: "role", role })}>
                    Edit
                  </Button>
                )}
              </td>
            </tr>
          ))}
        </Table>
      </Panel>

      {open?.kind === "person" && (
        <EditPerson
          person={open.person}
          roles={roles.data.roles}
          onClose={close}
          onSaved={(link) => {
            saved("Access saved.");
            if (link) setInvite(link);
          }}
        />
      )}
      {open?.kind === "role" && <EditRole role={open.role} permissions={roles.data.permissions} onClose={close} onSaved={() => saved("Role saved.")} />}
      {open?.kind === "remove" && (
        <ChangeDialog
          title="Remove from HQ"
          action={`Remove ${open.email}`}
          danger
          onClose={close}
          save={async (reason) => {
            await hq("/staff/remove", { email: open.email, reason });
            saved("Removed. Their HQ access has ended.");
          }}
        />
      )}
      {invite && <InviteLink invite={invite} onClose={() => setInvite(undefined)} />}
    </>
  );
}
