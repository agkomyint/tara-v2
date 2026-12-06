"use client";

import { useState } from "react";

import { ChangeDialog } from "@/components/change-dialog";
import { Loading } from "@/components/loading";
import { useMe } from "@/components/me";
import { Badge, Button, Notice, Panel, Stat, Table } from "@/components/ui";
import { hq, type GatherView, type MatchTally } from "@/lib/api";
import { count } from "@/lib/format";
import { useLoad } from "@/lib/use-load";

const verdicts = { match: "Match", below_bar: "Below the bar", no_language: "No shared language", avoided: "Met lately or blocked" };
const when = (iso: string) => new Date(iso).toLocaleString();
const rate = (tally: MatchTally) => (tally.confirmRate === null ? "–" : `${tally.confirmRate}%`);
const note = (tally: MatchTally) =>
  `${count(tally.confirmed)} of ${count(tally.matches)} confirmed · answers ${tally.answers.accepted} yes, ${tally.answers.declined} no, ${tally.answers.noAnswer} none · again ${tally.meetAgain.yes} yes, ${tally.meetAgain.no} no`;

/** What matching is doing: who waits, why pairs did or did not match, the latest matches and two weeks of numbers. */
export function Gather() {
  const me = useMe();
  const { data, error, reload } = useLoad<GatherView>("/gather");
  const [asking, setAsking] = useState(false);
  const [done, setDone] = useState<string>();
  if (!data) return <Loading error={error} retry={reload} />;
  const { pool, pairs, recent, stats } = data;
  return (
    <>
      <div className="flex justify-end gap-2">
        <Button variant="outline" size="sm" onClick={reload}>Refresh</Button>
        {me.owner && <Button size="sm" onClick={() => setAsking(true)}>Run a round now</Button>}
      </div>
      {done && <Notice tone="good">{done}</Notice>}
      <div className="grid gap-4 sm:grid-cols-3">
        <Stat label={`Meet now, ${stats.days} days`} value={rate(stats.live)} note={note(stats.live)} />
        <Stat label={`Daily round, ${stats.days} days`} value={rate(stats.round)} note={note(stats.round)} />
        <Stat label="Open to be matched" value={count(stats.people.optedIn)} note={`${count(stats.people.profiles)} profiles, ${count(stats.people.withTags)} with tags`} />
      </div>
      <Panel title="In the queue">
        <Table head={["Name", "About", "Languages", "Status", "Since"]} rows={pool.length} empty="Nobody is waiting.">
          {pool.map((row, index) => (
            <tr key={index}>
              <td>{row.name}</td>
              <td>{row.topic || "–"}</td>
              <td>{row.languages.join(", ")}</td>
              <td><Badge tone={row.status === "matched" ? "good" : "plain"}>{row.status}</Badge></td>
              <td>{when(row.joinedAt)}</td>
            </tr>
          ))}
        </Table>
      </Panel>
      <Panel title="Every waiting pair">
        <Table head={["Pair", "Score", "Bar", "Verdict", "In common"]} rows={pairs.length} empty="Fewer than two people waiting.">
          {pairs.map((pair, index) => (
            <tr key={index}>
              <td>{pair.a} + {pair.b}</td>
              <td>{pair.score}</td>
              <td>{pair.bar}</td>
              <td><Badge tone={pair.verdict === "match" ? "good" : "warn"}>{verdicts[pair.verdict]}</Badge></td>
              <td>{[pair.language, ...pair.shared].filter(Boolean).join(", ") || "–"}</td>
            </tr>
          ))}
        </Table>
      </Panel>
      <Panel title="Latest matches">
        <Table head={["When", "Kind", "People", "Status", "Why"]} rows={recent.length} empty="No matches yet.">
          {recent.map((row) => (
            <tr key={row.id}>
              <td className="whitespace-nowrap">{when(row.createdAt)}</td>
              <td>{row.kind}</td>
              <td>{(row.people ?? []).map((person) => `${person.name} (${person.response})`).join(", ")}</td>
              <td><Badge tone={row.status === "confirmed" ? "good" : row.status === "cancelled" ? "bad" : "plain"}>{row.status}</Badge></td>
              <td>{row.reason}</td>
            </tr>
          ))}
        </Table>
      </Panel>
      <Panel title="Per day">
        <Table head={["Day", "Matches", "Confirmed"]} rows={stats.perDay.length} empty="No matches yet.">
          {stats.perDay.map((row) => (
            <tr key={row.day}>
              <td className="font-mono">{row.day}</td>
              <td>{count(row.matches)}</td>
              <td>{count(row.confirmed)}</td>
            </tr>
          ))}
        </Table>
      </Panel>
      {asking && (
        <ChangeDialog
          title="Run a matching round now"
          action="Run round"
          onClose={() => setAsking(false)}
          save={async (reason) => {
            const round = await hq<{ proposed: number; closed: number; candidates: number }>("/gather/round", { reason });
            setDone(`Proposed ${round.proposed} meetings from ${round.candidates} people; closed ${round.closed}.`);
            setAsking(false);
            reload();
          }}
        >
          <p className="text-xs text-muted-foreground">Members who fit are proposed a meeting straight away.</p>
        </ChangeDialog>
      )}
    </>
  );
}
