"use client";

import type { Space, SpaceFile } from "@tara/sdk";
import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { ArrowLeft, Download, FileText, Settings, Upload } from "lucide-react";

import { MessageResponse } from "@/components/ai-elements/message";
import { AppBar } from "@/components/panel/app-bar";
import { SpaceSettings } from "@/components/panel/space-settings";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { errorText } from "@/lib/api";
import { ACCEPTED, buttonLabel, DOORS, fileSize, sniff, spacesClient } from "@/lib/spaces/client";
import { usePanelStore } from "@/stores/panel-store";

/** File addresses last about ten minutes, so a Space left open reads them again before that. */
const REFRESH_MS = 8 * 60 * 1000;

const STATE_NOTES = { waiting: "Waiting for approval", hidden: "Hidden", removed: "Removed", shown: null } as const;
const noteFor = (file: SpaceFile) => (file.state ? STATE_NOTES[file.state] : null);

/** A file being looked at. A quick action knows only the id and its label. */
type Looking = { id: string; name: string };

type Props = { slug: string; guest: boolean; bar: HTMLElement | null; onBack: () => void };

/** One Space: its welcome, buttons and files, and for its owner the settings. */
export function SpaceView({ slug, guest, bar, onBack }: Props) {
  const changed = usePanelStore((state) => state.changed);
  const active = usePanelStore((state) => state.active === "spaces");
  const [space, setSpace] = useState<Space>();
  const [files, setFiles] = useState<SpaceFile[]>();
  const [more, setMore] = useState(false);
  const [looking, setLooking] = useState<Looking | null>(null);
  const [settings, setSettings] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [sending, setSending] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const chooser = useRef<HTMLInputElement>(null);
  const again = () => setReload((now) => now + 1);

  useEffect(() => {
    if (!active) return;
    let stale = false;
    const read = () => Promise.all([spacesClient.get(slug), spacesClient.files(slug)]).then(
      ([found, list]) => { if (!stale) { setSpace(found); setFiles(list.files); setMore(list.more); } },
      (failure) => { if (!stale) setProblem(errorText(failure)); },
    );
    void read();
    const timer = setInterval(read, REFRESH_MS);
    return () => { stale = true; clearInterval(timer); };
  }, [slug, changed, reload, active]);

  const act = async (change: () => Promise<unknown>) => {
    try {
      await change();
      setProblem(null);
      again();
    } catch (failure) {
      setProblem(errorText(failure));
    }
  };

  const older = async () => {
    const last = files?.at(-1);
    if (!last) return;
    try {
      const list = await spacesClient.files(slug, { before: last.id });
      setFiles((now) => [...(now ?? []), ...list.files]);
      setMore(list.more);
    } catch (failure) {
      setProblem(errorText(failure));
    }
  };

  // One at a time, so a refusal stops the rest and says which file it was about.
  const add = async (event: ChangeEvent<HTMLInputElement>) => {
    const chosen = [...(event.target.files ?? [])];
    event.target.value = "";
    const max = space?.upload?.maxFileBytes ?? 0;
    setProblem(null);
    for (const [index, file] of chosen.entries()) {
      setSending(chosen.length > 1 ? `Adding ${index + 1} of ${chosen.length}…` : `Adding ${file.name}…`);
      try {
        if (file.size > max) throw new Error(`It is larger than ${fileSize(max)}.`);
        await spacesClient.upload(slug, file.name, file);
      } catch (failure) {
        setProblem(`${file.name}: ${errorText(failure)}`);
        break;
      }
    }
    setSending(null);
    again();
  };

  const owner = space?.role === "owner";
  const shown = looking ? files?.find((file) => file.id === looking.id) : undefined;
  const back = looking ? () => setLooking(null) : settings ? () => setSettings(false) : onBack;
  const backName = looking || settings ? "Back to the Space" : "All Spaces";
  const images = files?.filter((file) => file.type.startsWith("image/")) ?? [];
  const others = files?.filter((file) => !file.type.startsWith("image/")) ?? [];

  return <div className="flex min-h-0 flex-1 flex-col">
    {space ? <AppBar slot={bar} menu={owner
      ? [{ label: "Space settings", icon: Settings, onSelect: () => { setLooking(null); setSettings(true); } }]
      : [{ label: "All Spaces", icon: ArrowLeft, onSelect: onBack }]}>
      {space.upload && !space.archived ? <Button type="button" size="xs" variant="accent" disabled={!!sending} onClick={() => chooser.current?.click()}><Upload aria-hidden="true" />Add files</Button> : null}
    </AppBar> : null}
    <input ref={chooser} type="file" multiple accept={ACCEPTED} className="hidden" onChange={add} aria-hidden="true" tabIndex={-1} />
    <div className="flex items-center gap-1 border-b border-border px-2 py-1.5">
      <Button type="button" variant="ghost" size="icon-xs" aria-label={backName} title={backName} onClick={back}><ArrowLeft aria-hidden="true" /></Button>
      <h2 className="min-w-0 flex-1 truncate text-sm font-medium">{looking?.name ?? (settings ? "Settings" : (space?.name ?? "Space"))}</h2>
      {space && owner && !looking && !settings ? <>
        <Badge variant={space.door === "private" ? "secondary" : "outline"}>{DOORS[space.door].name}</Badge>
        <Button type="button" variant="ghost" size="icon-xs" aria-label="Space settings" title="Space settings" onClick={() => setSettings(true)}><Settings aria-hidden="true" /></Button>
      </> : null}
    </div>
    {sending ? <p role="status" className="px-3 py-2 text-xs text-muted-foreground">{sending}</p> : null}
    {problem ? <p role="alert" className="px-3 py-2 text-sm text-destructive">{problem}</p> : null}
    {!space ? (problem ? null : <p className="p-3 text-sm text-muted-foreground">Loading…</p>)
      : looking ? <Viewer key={looking.id} space={space} guest={guest} looking={looking} file={shown} onAct={act} onGone={() => setLooking(null)} />
      : settings && owner ? <SpaceSettings space={space} onSaved={(saved) => { setSpace(saved); again(); }} />
      : <ScrollArea className="flex-1">
        <div className="mx-auto w-full max-w-md space-y-4 p-4">
          {space.archived ? <div className="flex items-center justify-between gap-2 rounded-lg bg-muted p-2">
            <p className="text-xs text-muted-foreground">This Space is archived.</p>
            {owner ? <Button type="button" size="xs" variant="outline" onClick={() => void act(() => spacesClient.restore(slug))}>Restore</Button> : null}
          </div> : null}
          {owner ? null : <p className="text-xs text-muted-foreground">By {space.owner}</p>}
          {space.welcome || space.summary ? <p className="text-sm break-words whitespace-pre-wrap">{space.welcome || space.summary}</p> : null}
          {space.actions.length ? <div className="flex flex-wrap gap-2">
            {space.actions.map((action) => <Button key={`${action.fileId}:${action.label}`} type="button" size="sm" variant="outline" onClick={() => setLooking({ id: action.fileId, name: action.label })}>{action.label}</Button>)}
          </div> : null}
          {space.upload && !space.archived && !owner ? <p className="text-xs text-muted-foreground">
            What you add is seen by {space.upload.seenBy === "everyone" ? "everyone who can get into this Space" : "its owner and you"}{space.upload.needsApproval ? ", once the owner approves it" : ""}.
          </p> : null}
          {space.storage ? <p className="text-xs text-muted-foreground">
            {fileSize(space.storage.used)} of {fileSize(space.storage.free)} used across your Spaces{space.storage.waiting ? ` · ${space.storage.waiting} waiting for you` : ""}
          </p> : null}
          {!files ? <p className="text-sm text-muted-foreground">Loading…</p> : null}
          {files?.length === 0 ? <p className="text-sm text-muted-foreground">{space.upload ? "Nothing here yet. Add a file." : "Nothing here yet."}</p> : null}
          {images.length ? <ul aria-label="Pictures" className="grid grid-cols-3 gap-2">
            {images.map((file) => <li key={file.id}>
              <button type="button" onClick={() => setLooking({ id: file.id, name: file.name })} aria-label={file.name} className="relative block aspect-square w-full overflow-hidden rounded-lg border border-border bg-muted outline-none focus-visible:ring-2 focus-visible:ring-ring">
                {/* A short-lived address on the core, which `next/image` would only copy and outlive. */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={file.url} alt="" loading="lazy" className={`size-full object-cover ${noteFor(file) ? "opacity-50" : ""}`} />
                {noteFor(file) ? <span className="absolute inset-x-0 bottom-0 truncate bg-background/85 px-1 py-0.5 text-xs">{noteFor(file)}</span> : null}
              </button>
            </li>)}
          </ul> : null}
          {others.length ? <ul aria-label="Files" className="space-y-2">
            {others.map((file) => <li key={file.id}>
              <button type="button" onClick={() => setLooking({ id: file.id, name: file.name })} className="flex w-full items-center gap-2 rounded-xl border border-border bg-card p-3 text-left outline-none transition-colors hover:border-accent/60 focus-visible:ring-2 focus-visible:ring-ring">
                <FileText className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                <span className="min-w-0 flex-1 truncate text-sm font-medium">{file.name}</span>
                <span className="shrink-0 text-xs text-muted-foreground">{noteFor(file) ?? fileSize(file.size)}</span>
              </button>
            </li>)}
          </ul> : null}
          {more ? <Button type="button" size="sm" variant="ghost" onClick={() => void older()}>Show older</Button> : null}
        </div>
      </ScrollArea>}
  </div>;
}

type ViewerProps = {
  space: Space;
  guest: boolean;
  looking: Looking;
  /** Missing when the file is older than the ones listed. */
  file: SpaceFile | undefined;
  onAct: (change: () => Promise<unknown>) => Promise<void>;
  onGone: () => void;
};

type Content = { url: string; type: ReturnType<typeof sniff>; text: string };

function Viewer({ space, guest, looking, file, onAct, onGone }: ViewerProps) {
  const [content, setContent] = useState<Content>();
  const [problem, setProblem] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [reporting, setReporting] = useState(false);
  const owner = space.role === "owner";
  const slug = space.slug;

  useEffect(() => {
    let stale = false;
    let url = "";
    spacesClient.read(slug, looking.id).then(
      (buffer) => {
        if (stale) return;
        const type = sniff(new Uint8Array(buffer, 0, Math.min(buffer.byteLength, 16)));
        url = URL.createObjectURL(new Blob([buffer], { type }));
        setContent({ url, type, text: type === "text/plain" ? new TextDecoder().decode(buffer) : "" });
      },
      (failure) => { if (!stale) setProblem(errorText(failure)); },
    );
    return () => { stale = true; if (url) URL.revokeObjectURL(url); };
  }, [slug, looking.id]);

  const name = file?.name ?? looking.name;
  const isButton = space.actions.some((action) => action.fileId === looking.id);
  const mayRemove = !!file && (owner || file.mine) && file.state !== "removed";
  const remove = () => void onAct(async () => {
    await spacesClient.remove(slug, looking.id);
    onGone();
  });

  const shownContent = () => {
    if (!content) return null;
    if (content.type === "application/pdf") return <p className="text-sm text-muted-foreground">A PDF. Download it to read it.</p>;
    if (content.type !== "text/plain") {
      // Bytes already in the page, which `next/image` cannot load.
      // eslint-disable-next-line @next/next/no-img-element
      return <img src={content.url} alt={name} className="mx-auto max-w-full rounded-lg" />;
    }
    if (/\.(txt|csv)$/i.test(name)) return <pre className="font-mono text-xs leading-relaxed break-words whitespace-pre-wrap">{content.text}</pre>;
    // Someone else's writing: no raw HTML, and no pictures fetched from elsewhere.
    return <MessageResponse skipHtml components={{ img: ({ alt }) => <span className="text-muted-foreground">{alt}</span> }}>{content.text}</MessageResponse>;
  };

  return <div className="flex min-h-0 flex-1 flex-col">
    <ScrollArea className="flex-1">
      <div className="p-3">
        {problem ? <p role="alert" className="text-sm text-destructive">{problem}</p> : null}
        {!content && !problem ? <p className="text-sm text-muted-foreground">Loading…</p> : null}
        {shownContent()}
      </div>
    </ScrollArea>
    <div className="space-y-2 border-t border-border p-2">
      {file ? <p className="truncate text-xs text-muted-foreground">
        {file.by} · {fileSize(file.size)}{noteFor(file) ? ` · ${noteFor(file)}` : ""}{file.reports ? ` · Reported ${file.reports}×` : ""}
      </p> : null}
      <div className="flex flex-wrap gap-1">
        {content ? <Button size="xs" variant="outline" nativeButton={false} render={<a href={content.url} download={name} />}><Download aria-hidden="true" />Download</Button> : null}
        {owner && file && file.state !== "shown" ? <Button type="button" size="xs" variant="accent" onClick={() => void onAct(() => spacesClient.setState(slug, file.id, "shown"))}>{file.state === "waiting" ? "Approve" : file.state === "removed" ? "Restore" : "Show"}</Button> : null}
        {owner && file && (file.state === "shown" || file.state === "waiting") ? <Button type="button" size="xs" variant="outline" onClick={() => void onAct(() => spacesClient.setState(slug, file.id, "hidden"))}>Hide</Button> : null}
        {owner && file?.state === "shown" && !isButton && space.actions.length < 6 ? <Button type="button" size="xs" variant="outline" onClick={() => void onAct(() => spacesClient.update(slug, { actions: [...space.actions, { kind: "file", label: buttonLabel(file.name), fileId: file.id }] }))}>Add as button</Button> : null}
        {mayRemove ? asking
          ? <>
            <Button type="button" size="xs" variant="destructive" onClick={remove}>Yes, remove</Button>
            <Button type="button" size="xs" variant="ghost" onClick={() => setAsking(false)}>Keep</Button>
          </>
          : <Button type="button" size="xs" variant="ghost" onClick={() => setAsking(true)}>Remove</Button> : null}
        {!guest && !owner && file && !file.mine && !reporting ? <Button type="button" size="xs" variant="ghost" onClick={() => setReporting(true)}>Report</Button> : null}
      </div>
      {reporting ? <Report slug={slug} id={looking.id} onClose={() => setReporting(false)} /> : null}
    </div>
  </div>;
}

function Report({ slug, id, onClose }: { slug: string; id: string; onClose: () => void }) {
  const [reason, setReason] = useState("");
  const [outcome, setOutcome] = useState<{ sent: boolean; message: string }>();

  const send = async (event: FormEvent) => {
    event.preventDefault();
    try {
      await spacesClient.report(slug, id, reason);
      setOutcome({ sent: true, message: "Reported. Thank you." });
    } catch (failure) {
      setOutcome({ sent: false, message: errorText(failure) });
    }
  };

  if (outcome?.sent) return <p role="status" className="text-xs text-muted-foreground">{outcome.message}</p>;
  return <form onSubmit={send} className="space-y-2">
    <Input aria-label="What is wrong with it" placeholder="What is wrong with it?" required maxLength={300} autoFocus value={reason} onChange={(event) => setReason(event.target.value)} />
    {outcome ? <p role="alert" className="text-xs text-destructive">{outcome.message}</p> : null}
    <div className="flex gap-1">
      <Button type="submit" size="xs" variant="accent" disabled={!reason.trim()}>Send report</Button>
      <Button type="button" size="xs" variant="ghost" onClick={onClose}>Cancel</Button>
    </div>
  </form>;
}
