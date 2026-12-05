"use client";

import type { Space, SpaceDoor, SpaceMember } from "@tara/sdk";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Textarea } from "@/components/ui/textarea";
import { errorText } from "@/lib/api";
import { DOORS, spacesClient } from "@/lib/spaces/client";

/** The owner's controls: the words, the door, uploads, buttons, invited people and archiving. */
export function SpaceSettings({ space, onSaved }: { space: Space; onSaved: (space: Space) => void }) {
  const [name, setName] = useState(space.name);
  const [summary, setSummary] = useState(space.summary);
  const [welcome, setWelcome] = useState(space.welcome);
  const [door, setDoor] = useState<SpaceDoor>(space.door);
  const [uploads, setUploads] = useState(space.settings?.uploadsFrom === "invited");
  const [seenBy, setSeenBy] = useState(space.settings?.uploadsSeenBy ?? "owner");
  const [approval, setApproval] = useState(space.settings?.uploadsApproval ?? true);
  const [note, setNote] = useState<{ bad: boolean; text: string }>();
  const [busy, setBusy] = useState(false);

  const run = async (change: () => Promise<Space>, done: string) => {
    setBusy(true);
    try {
      onSaved(await change());
      setNote({ bad: false, text: done });
    } catch (failure) {
      setNote({ bad: true, text: errorText(failure) });
    }
    setBusy(false);
  };
  const save = (event: FormEvent) => {
    event.preventDefault();
    void run(() => spacesClient.update(space.slug, { name, summary, welcome, door, uploadsFrom: uploads ? "invited" : "nobody", uploadsSeenBy: seenBy, uploadsApproval: approval }), "Saved.");
  };
  const archive = () => void run(async () => {
    await (space.archived ? spacesClient.restore(space.slug) : spacesClient.archive(space.slug));
    return spacesClient.get(space.slug);
  }, space.archived ? "Restored." : "Archived. Nothing is deleted.");

  // Share links have no screen, so that door is only shown where it is already chosen.
  const doors = (Object.keys(DOORS) as SpaceDoor[]).filter((id) => id !== "link" || space.door === "link");

  return <ScrollArea className="flex-1">
    <div className="mx-auto w-full max-w-md space-y-6 p-4">
      <form onSubmit={save} className="space-y-4">
        <div className="space-y-1.5">
          <Label htmlFor="space-name">Name</Label>
          <Input id="space-name" required maxLength={80} value={name} onChange={(event) => setName(event.target.value)} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="space-summary">Short description</Label>
          <Input id="space-summary" maxLength={300} value={summary} onChange={(event) => setSummary(event.target.value)} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="space-welcome">Welcome text</Label>
          <Textarea id="space-welcome" maxLength={2000} value={welcome} onChange={(event) => setWelcome(event.target.value)} />
        </div>
        <fieldset className="space-y-1.5">
          <legend className="mb-1.5 text-sm font-medium">Who can get in</legend>
          {doors.map((id) => <Choice key={id} type="radio" name="space-door" checked={door === id} onChange={() => setDoor(id)}>{DOORS[id].name}</Choice>)}
          <p className="text-xs text-muted-foreground">{DOORS[door].means}</p>
        </fieldset>
        <fieldset className="space-y-1.5">
          <legend className="mb-1.5 text-sm font-medium">Uploads</legend>
          <Choice type="checkbox" checked={uploads} onChange={() => setUploads(!uploads)}>Invited people may add files</Choice>
          {uploads ? <>
            <Choice type="checkbox" checked={seenBy === "everyone"} onChange={() => setSeenBy(seenBy === "everyone" ? "owner" : "everyone")}>Everyone who can get in sees them</Choice>
            <Choice type="checkbox" checked={approval} onChange={() => setApproval(!approval)}>I approve each one first</Choice>
            <p className="text-xs text-muted-foreground">Their files count towards your storage. Each person also needs “May add files” below.</p>
          </> : null}
        </fieldset>
        <div className="flex items-center gap-3">
          <Button type="submit" size="sm" variant="accent" disabled={busy || !name.trim()}>Save</Button>
          {note ? <p role={note.bad ? "alert" : "status"} className={`text-xs ${note.bad ? "text-destructive" : "text-muted-foreground"}`}>{note.text}</p> : null}
        </div>
      </form>

      <section className="space-y-2">
        <h3 className="text-sm font-medium">Buttons</h3>
        {space.actions.length === 0 ? <p className="text-xs text-muted-foreground">Open a file and choose “Add as button”, or ask Tara.</p> : null}
        <ul className="space-y-1">
          {space.actions.map((action, index) => <li key={`${action.fileId}:${action.label}`} className="flex items-center justify-between gap-2 rounded-lg border border-border px-2 py-1">
            <span className="min-w-0 truncate text-sm">{action.label}</span>
            <Button type="button" size="icon-xs" variant="ghost" disabled={busy} aria-label={`Remove the ${action.label} button`} title="Remove button" onClick={() => void run(() => spacesClient.update(space.slug, { actions: space.actions.filter((_, other) => other !== index) }), "Button removed.")}><X aria-hidden="true" /></Button>
          </li>)}
        </ul>
      </section>

      <Invited slug={space.slug} />

      <section className="space-y-2">
        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={archive}>{space.archived ? "Restore Space" : "Archive Space"}</Button>
        {space.archived ? null : <p className="text-xs text-muted-foreground">An archived Space closes to everyone else. You can restore it.</p>}
      </section>
    </div>
  </ScrollArea>;
}

function Choice({ children, ...input }: { children: ReactNode; type: "radio" | "checkbox"; name?: string; checked: boolean; onChange: () => void }) {
  return <label className="flex items-center gap-2 text-sm">
    <input {...input} className="size-4 shrink-0 accent-accent" />
    {children}
  </label>;
}

function Invited({ slug }: { slug: string }) {
  const [members, setMembers] = useState<SpaceMember[]>();
  const [email, setEmail] = useState("");
  const [canUpload, setCanUpload] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let stale = false;
    spacesClient.members(slug).then(
      (list) => { if (!stale) setMembers(list); },
      (failure) => { if (!stale) setProblem(errorText(failure)); },
    );
    return () => { stale = true; };
  }, [slug, reload]);

  const act = async (change: () => Promise<unknown>) => {
    try {
      await change();
      setProblem(null);
      setReload((now) => now + 1);
      return true;
    } catch (failure) {
      setProblem(errorText(failure));
      return false;
    }
  };
  const invite = async (event: FormEvent) => {
    event.preventDefault();
    if (await act(() => spacesClient.invite(slug, email, canUpload))) setEmail("");
  };

  return <section className="space-y-2">
    <h3 className="text-sm font-medium">Invited people</h3>
    <p className="text-xs text-muted-foreground">No email is sent. Tell them to sign in with that address and look under Joined.</p>
    <ul className="space-y-1">
      {members?.map((member) => <li key={member.id} className="flex items-center justify-between gap-2 rounded-lg border border-border px-2 py-1">
        <span className="min-w-0 truncate text-sm">{member.email}</span>
        <span className="flex shrink-0 items-center gap-1">
          <Button type="button" size="xs" variant={member.can_upload ? "secondary" : "ghost"} aria-pressed={member.can_upload} onClick={() => void act(() => spacesClient.invite(slug, member.email, !member.can_upload))}>{member.can_upload ? "May add files" : "Looks only"}</Button>
          <Button type="button" size="icon-xs" variant="ghost" aria-label={`Remove ${member.email}`} title="Remove" onClick={() => void act(() => spacesClient.uninvite(slug, member.id))}><X aria-hidden="true" /></Button>
        </span>
      </li>)}
    </ul>
    <form onSubmit={invite} className="space-y-2">
      <div className="flex gap-2">
        <Input type="email" aria-label="Email to invite" placeholder="Email" required value={email} onChange={(event) => setEmail(event.target.value)} />
        <Button type="submit" size="sm" variant="outline">Invite</Button>
      </div>
      <Choice type="checkbox" checked={canUpload} onChange={() => setCanUpload(!canUpload)}>May add files</Choice>
    </form>
    {problem ? <p role="alert" className="text-xs text-destructive">{problem}</p> : null}
  </section>;
}
