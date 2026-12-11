"use client";

import { useState } from "react";

import { ChangeDialog } from "@/components/change-dialog";
import { Loading } from "@/components/loading";
import { Badge, Button, Field, Input, Notice, Panel, Table, TextArea } from "@/components/ui";
import { hq, type Announcement } from "@/lib/api";
import { when } from "@/lib/format";
import { useLoad } from "@/lib/use-load";

const KINDS = [
  { id: "news", label: "News" },
  { id: "release", label: "Release" },
  { id: "maintenance", label: "Maintenance" },
] as const;

function Post({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [kind, setKind] = useState<Announcement["kind"]>("news");
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [days, setDays] = useState("7");
  const lasting = days.trim() === "" ? null : Number(days);
  const ready = title.trim().length > 0 && body.trim().length > 0 && (lasting === null || (Number.isInteger(lasting) && lasting >= 1 && lasting <= 365));
  return (
    <ChangeDialog
      title="Announce to every member"
      action="Post"
      ready={ready}
      onClose={onClose}
      save={async (reason) => {
        await hq("/announcements", { kind, title: title.trim(), body: body.trim(), days: lasting, reason });
        onDone();
      }}
    >
      <div className="flex gap-1" role="radiogroup" aria-label="Kind">
        {KINDS.map((option) => (
          <Button key={option.id} size="sm" variant={kind === option.id ? "primary" : "outline"} role="radio" aria-checked={kind === option.id} onClick={() => setKind(option.id)}>
            {option.label}
          </Button>
        ))}
      </div>
      <Field label="Title" hint="Up to 120 characters">
        <Input value={title} onChange={(event) => setTitle(event.target.value)} maxLength={120} autoFocus />
      </Field>
      <Field label="Message" hint="Plain text, up to 2,000 characters. Every signed-in member sees it on the main site.">
        <TextArea value={body} onChange={(event) => setBody(event.target.value)} maxLength={2000} />
      </Field>
      <Field label="Show for how many days" hint="1 to 365; empty keeps it up until you end it">
        <Input inputMode="numeric" value={days} onChange={(event) => setDays(event.target.value)} maxLength={3} />
      </Field>
    </ChangeDialog>
  );
}

function End({ announcement, onClose, onDone }: { announcement: Announcement; onClose: () => void; onDone: () => void }) {
  return (
    <ChangeDialog
      title={`End "${announcement.title}"`}
      action="End now"
      danger
      onClose={onClose}
      save={async (reason) => {
        await hq(`/announcements/${announcement.id}/end`, { reason });
        onDone();
      }}
    >
      <p className="text-sm text-muted-foreground">Members stop seeing it. It stays in this list and in the log.</p>
    </ChangeDialog>
  );
}

export function Announcements() {
  const { data, error, reload } = useLoad<{ announcements: Announcement[] }>("/announcements");
  const [posting, setPosting] = useState(false);
  const [ending, setEnding] = useState<Announcement>();
  const [done, setDone] = useState<string>();
  if (!data) return <Loading error={error} retry={reload} />;
  const list = data.announcements;
  return (
    <>
      {done && <Notice tone="good">{done}</Notice>}
      <Panel
        title="Announcements"
        action={
          <Button size="sm" onClick={() => setPosting(true)}>
            New announcement
          </Button>
        }
      >
        <Table head={["", "Title", "Posted", "Until", ""]} rows={list.length} empty="Nothing has been announced yet.">
          {list.map((item) => (
            <tr key={item.id}>
              <td>
                <Badge tone={item.live ? "good" : "plain"}>{item.live ? "Showing" : "Ended"}</Badge>
              </td>
              <td>
                <div className="font-medium">{item.title}</div>
                <div className="max-w-md truncate text-muted-foreground">
                  {item.kind} · {item.body}
                </div>
              </td>
              <td>{when(item.created)}</td>
              <td>{item.expires ? when(item.expires) : "Until ended"}</td>
              <td className="text-right">
                {item.live && (
                  <Button size="sm" variant="outline" onClick={() => setEnding(item)}>
                    End
                  </Button>
                )}
              </td>
            </tr>
          ))}
        </Table>
      </Panel>
      {posting && (
        <Post
          onClose={() => setPosting(false)}
          onDone={() => {
            setPosting(false);
            setDone("Posted. Members see it the next time a page loads.");
            reload();
          }}
        />
      )}
      {ending && (
        <End
          announcement={ending}
          onClose={() => setEnding(undefined)}
          onDone={() => {
            setEnding(undefined);
            setDone("Ended.");
            reload();
          }}
        />
      )}
    </>
  );
}
