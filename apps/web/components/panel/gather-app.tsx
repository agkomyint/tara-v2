"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Check, Plus, Sparkles, Users, Video } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";

import { AboutYou } from "@/components/gather/about-you";
import { DropIns } from "@/components/gather/drop-ins";
import { Face, LiveDot, Section, When, WhenStacked } from "@/components/gather/gather-parts";
import { MeetNow } from "@/components/gather/meet-now";
import { useAct } from "@/components/panel/use-act";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { errorText } from "@/lib/api";
import { codeFrom, gatherClient, MAX_PEOPLE, type Answer, type CirclePerson, type DropIn, type LiveMeeting, type Meeting, type Profile } from "@/lib/gather/client";
import { usePanelStore } from "@/stores/panel-store";
import { useWorkspaceStore } from "@/stores/workspace-store";

/** Gather in Orbit: meet someone now, drop in, get matched and the circle. */
export function GatherApp() {
  const status = useWorkspaceStore((state) => state.viewer.status);
  if (status === "loading") return <p className="p-4 text-sm text-muted-foreground">Loading…</p>;
  if (status !== "user") return <SignIn />;
  return <ScrollArea className="flex-1">
    <div className="mx-auto w-full max-w-xl p-4"><Home /></div>
  </ScrollArea>;
}

function SignIn() {
  const pathname = usePathname();
  return <p className="p-4 text-sm text-muted-foreground">
    <Link href={`/login?next=${encodeURIComponent(pathname)}`} className="text-foreground underline underline-offset-2">Sign in</Link> to start a call or meet someone.
  </p>;
}

type Data = { profile: Profile; meetings: Meeting[]; live: LiveMeeting[]; circle: CirclePerson[]; dropIns: DropIn[]; at: number };

function Home() {
  const call = usePanelStore((state) => state.call);
  const setCall = usePanelStore((state) => state.setCall);
  const changed = usePanelStore((state) => state.changed);
  const router = useRouter();
  const [data, setData] = useState<Data>();
  const [error, setError] = useState<string | null>(null);
  const [composing, setComposing] = useState(false);
  const [panel, setPanel] = useState<PanelName | null>(null);
  // "Meet someone else now" after a call comes back as ?meet=now.
  const [meetNow] = useState(() => new URLSearchParams(window.location.search).get("meet") === "now");

  const reload = useCallback(() => Promise.all([gatherClient.profile(), gatherClient.meetings(), gatherClient.circle(), gatherClient.dropIns()]).then(
    ([profile, meetings, circle, open]) => { setData({ profile: profile.profile, ...meetings, circle: circle.people, dropIns: open.dropIns, at: Date.now() }); setError(null); },
    (cause: unknown) => setError(errorText(cause))), []);
  useEffect(() => { void reload(); }, [reload, changed]);

  const answer = async (id: string, choice: Answer) => {
    setError(null);
    try { await gatherClient.answer(id, choice); await reload(); }
    catch (cause) { setError(errorText(cause)); }
  };

  const meetings = data?.meetings ?? [];
  const circle = data?.circle ?? [];
  const now = data?.at ?? 0;
  const endsAt = (meeting: Meeting) => Date.parse(meeting.startsAt) + meeting.minutes * 60_000;
  const proposals = meetings.filter((meeting) => meeting.status === "proposed" && Date.parse(meeting.respondBy) > now);
  const upcoming = meetings.filter((meeting) => meeting.status === "confirmed" && meeting.myResponse === "accepted" && endsAt(meeting) > now);
  const past = [
    ...meetings.filter((meeting) => meeting.canSayAgain && meeting.meetAgain === null).map((meeting) => ({ id: meeting.meetingId, names: meeting.people.map((person) => person.name) })),
    ...(data?.live ?? []).filter((meeting) => meeting.meetAgain === null).map((meeting) => ({ id: meeting.meetingId, names: [meeting.name] })),
  ];
  const liveNow = data?.dropIns.filter((meeting) => meeting.state === "live").length ?? 0;

  return <div className="space-y-10">
    {call ? <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border p-3">
      <p className="text-sm">A call is ready: <span className="font-mono">{call}</span></p>
      <Button type="button" size="xs" variant="accent" onClick={() => { setCall(null); router.push(`/meet/${call}`); }}>Open it</Button>
    </div> : null}
    <header className="space-y-5">
      <MeetNow onDropIn={() => setPanel("drop-in")} autoStart={meetNow && Boolean(data)} languages={data?.profile.languages ?? []} />
      <nav aria-label="More ways to meet" className="flex flex-wrap items-center gap-2 pt-2">
        <Button variant="outline" onClick={() => setPanel("call")}><Plus className="size-4" />Start a call</Button>
        <Button variant="outline" onClick={() => setPanel("drop-in")} disabled={!data}>{liveNow ? <LiveDot label={`Drop in · ${liveNow} live`} /> : <><Video className="size-4" />Drop in</>}</Button>
        <Button variant="outline" onClick={() => setPanel("matched")} disabled={!data}><Sparkles className="size-4" />Get matched{data?.profile.optedIn ? <Check className="size-4 text-accent" aria-label="on" /> : null}</Button>
        <Button variant="outline" onClick={() => setPanel("circle")} disabled={!data}><Users className="size-4" />Your circle{circle.length ? <span className="tabular-nums text-muted-foreground">{circle.length}</span> : null}</Button>
      </nav>
    </header>

    {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}

    {proposals.length ? <Section title="Tara thinks you should meet" hint="Say yes and it's on once the others do too.">
      <ul className="border-b border-border">{proposals.map((meeting) => <li key={meeting.meetingId} className="space-y-3 border-t border-border py-5">
        <div className="flex flex-wrap items-center gap-3">
          <span className="flex -space-x-2">{meeting.people.map((person) => <Face key={person.name} name={person.name} />)}</span>
          <p className="font-medium">{meeting.people.map((person) => person.name).join(", ")}</p>
          <span className="text-sm text-muted-foreground"><When iso={meeting.startsAt} /></span>
        </div>
        <p className="max-w-2xl text-lg text-pretty">{meeting.reason}</p>
        {meeting.people.some((person) => person.intro) ? <ul className="space-y-0.5 text-sm text-muted-foreground">{meeting.people.map((person) => person.intro ? <li key={person.name}><span className="font-medium text-foreground">{person.name}</span> · {person.intro.replace(/^[^:]+:\s*/, "")}</li> : null)}</ul> : null}
        {meeting.myResponse === "pending" ? <div className="flex flex-wrap items-center gap-2">
          <Button variant="accent" onClick={() => void answer(meeting.meetingId, "accept")}>I&apos;m in</Button>
          <Button variant="ghost" onClick={() => void answer(meeting.meetingId, "decline")}>Not this time</Button>
          <span className="text-xs text-muted-foreground">Answer by <When iso={meeting.respondBy} /></span>
        </div> : <p className="text-sm text-muted-foreground">{meeting.myResponse === "accepted" ? "You said yes. Waiting for the others." : "You passed on this one."}</p>}
      </li>)}</ul>
    </Section> : null}

    {upcoming.length ? <Section title="Your calls">
      <ul className="border-b border-border">{upcoming.map((meeting) => <li key={meeting.meetingId} className="grid grid-cols-[4.5rem_1fr] gap-x-4 gap-y-3 border-t border-border py-5">
        <WhenStacked iso={meeting.startsAt} />
        <div className="min-w-0 space-y-1.5">
          <div className="flex items-center gap-2"><span className="flex -space-x-2">{meeting.people.map((person) => <Face key={person.name} name={person.name} size="sm" />)}</span><p className="font-medium">With {meeting.people.map((person) => person.name).join(", ")}</p></div>
          <p className="text-sm text-muted-foreground text-pretty">{meeting.reason}</p>
          {meeting.agenda ? <details className="text-sm"><summary className="cursor-pointer text-muted-foreground">Agenda</summary><p className="mt-1 whitespace-pre-line">{meeting.agenda}</p></details> : null}
        </div>
        <div className="col-span-2">{meeting.code ? <Button variant="accent" nativeButton={false} render={<Link href={`/meet/${meeting.code}`} />}><Video className="size-4" />Join</Button> : <span className="text-sm text-muted-foreground">The room opens here.</span>}</div>
      </li>)}</ul>
    </Section> : null}


    {past.length ? <Section title="How did it go?" hint="Only you see your answer. If you both say yes, you join each other's circle.">
      <ul className="border-b border-border">{past.map((meeting) => <li key={meeting.id} className="flex flex-wrap items-center gap-3 border-t border-border py-4">
        <span className="flex -space-x-2">{meeting.names.map((name) => <Face key={name} name={name} size="sm" />)}</span>
        <p className="mr-auto text-[15px]">Meet {meeting.names.join(", ")} again?</p>
        <Button size="sm" variant="accent" onClick={() => void answer(meeting.id, "again")}><Check className="size-4" />Yes</Button>
        <Button size="sm" variant="ghost" onClick={() => void answer(meeting.id, "not_again")}>No</Button>
      </li>)}</ul>
    </Section> : null}

    <Panel open={panel === "call"} onClose={() => setPanel(null)} title="Start a call">
      <Section title="Start a call"><Calls /></Section>
    </Panel>
    {data ? <>
      <Panel open={panel === "drop-in"} onClose={() => setPanel(null)} title="Drop in">
        <DropIns initial={data.dropIns} composing={composing} onComposingChange={setComposing} />
      </Panel>
      <Panel open={panel === "matched"} onClose={() => setPanel(null)} title="Get matched">
        <AboutYou initial={data.profile} onSaved={() => void reload()} />
      </Panel>
    </> : null}
    <Panel open={panel === "circle"} onClose={() => setPanel(null)} title="Your circle">
      <Section title="Your circle" hint={circle.length ? "People you both wanted to meet again." : "After a call, if you both want to meet again, they show up here."}>
        {circle.length ? <ul className="flex flex-wrap gap-x-6 gap-y-4">{circle.map((person, index) => <li key={`${person.name}-${index}`} className="flex items-center gap-2.5">
          <Face name={person.name} />
          <div className="leading-tight"><p className="font-medium">{person.name}</p><p className="text-xs text-muted-foreground">Met {person.metTimes === 1 ? "once" : `${person.metTimes} times`}{person.workingOn ? ` · ${person.workingOn}` : ""}</p></div>
        </li>)}</ul> : null}
      </Section>
    </Panel>
  </div>;
}

function Calls() {
  const router = useRouter();
  const [typed, setTyped] = useState("");
  const key = useRef("");
  const { busy, problem, act } = useAct(() => {});
  const code = codeFrom(typed);

  const start = () => void act(async () => {
    key.current ||= crypto.randomUUID();
    const made = await gatherClient.start(key.current);
    key.current = "";
    router.push(`/meet/${made.code}`);
  });
  const join = (event: FormEvent) => {
    event.preventDefault();
    if (code) router.push(`/meet/${code}`);
  };

  return <div className="space-y-3">
    <p className="text-sm text-muted-foreground">Video, screen sharing and chat for up to {MAX_PEOPLE} people. Share the link; they sign in to join.</p>
    <Button type="button" variant="accent" disabled={busy} onClick={start}><Video aria-hidden="true" />Start a call</Button>
    <form className="flex gap-2" onSubmit={join}>
      <Input aria-label="Call code or link" placeholder="Enter a code or link" autoComplete="off" value={typed} onChange={(change) => setTyped(change.target.value)} />
      <Button type="submit" variant="outline" disabled={!code}>Join</Button>
    </form>
    {problem ? <p role="alert" className="text-sm text-destructive">{problem}</p> : null}
  </div>;
}

type PanelName = "call" | "drop-in" | "matched" | "circle" | "engine";

/** A side panel for what is not needed every visit. */
function Panel({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: ReactNode }) {
  return <Sheet open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
    <SheetContent side="right" className="w-full gap-0 overflow-y-auto px-5 pb-10 pt-12 data-[side=right]:w-full data-[side=right]:sm:max-w-xl sm:px-8">
      <SheetTitle className="sr-only">{title}</SheetTitle>
      {children}
    </SheetContent>
  </Sheet>;
}
