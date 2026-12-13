"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { MessageSquare, RefreshCw, TriangleAlert } from "lucide-react";

import { AppBar } from "@/components/panel/app-bar";
import { CraftPage } from "@/components/crafts/craft-page";
import { Button } from "@tara/ui/ui/button";
import { Input } from "@tara/ui/ui/input";
import { ScrollArea } from "@tara/ui/ui/scroll-area";
import { errorText } from "@/lib/api";
import { craftsClient, type Country, type Craft, type CraftCard } from "@/lib/crafts/client";
import { usePanelStore } from "@/stores/panel-store";
import { useWorkspaceStore } from "@/stores/workspace-store";

/** The ASEAN crafts archive in Orbit: find a craft by country or word, then its credited pictures and sources. */
export function CraftsApp({ bar, onText }: { bar: HTMLElement | null; onText: (text: string) => void }) {
  const viewer = useWorkspaceStore((state) => state.viewer.status);
  const pathname = usePathname();

  if (viewer === "loading") return <p className="p-4 text-sm text-muted-foreground">Loading…</p>;
  if (viewer !== "user") return <p className="p-4 text-sm text-muted-foreground">
    <Link href={`/login?next=${encodeURIComponent(pathname)}`} className="text-foreground underline underline-offset-2">Sign in</Link> to open the crafts archive.
  </p>;
  return <Archive bar={bar} onText={onText} />;
}

function Archive({ bar, onText }: { bar: HTMLElement | null; onText: (text: string) => void }) {
  const looking = usePanelStore((state) => state.active === "crafts");
  const [countries, setCountries] = useState<Country[]>([]);
  const [country, setCountry] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<{ key: string; total: number; crafts: CraftCard[] }>();
  const [open, setOpen] = useState<string | null>(null);
  const [craft, setCraft] = useState<Craft>();
  const [problem, setProblem] = useState<string | null>(null);
  const [again, setAgain] = useState(0);
  const key = `${country ?? ""}\n${query.trim()}`;

  useEffect(() => {
    if (!looking) return;
    let stale = false;
    craftsClient.countries().then((answer) => { if (!stale) setCountries(answer.countries); }, () => {});
    return () => { stale = true; };
  }, [looking, again]);

  useEffect(() => {
    if (!looking || open) return;
    let stale = false;
    const wanted = query.trim();
    const timer = setTimeout(() => {
      craftsClient.search(wanted, country).then(
        (answer) => { if (!stale) { setFound({ key: `${country ?? ""}\n${wanted}`, ...answer }); setProblem(null); } },
        (failure) => { if (!stale) setProblem(errorText(failure)); },
      );
    }, 200);
    return () => { stale = true; clearTimeout(timer); };
  }, [looking, open, query, country, again]);

  useEffect(() => {
    if (!open) return;
    let stale = false;
    craftsClient.read(open).then(
      (answer) => { if (!stale) { setCraft(answer); setProblem(null); } },
      (failure) => { if (!stale) setProblem(errorText(failure)); },
    );
    return () => { stale = true; };
  }, [open, again]);

  const shown = open && craft?.id === open ? craft : undefined;
  const current = found?.key === key ? found : undefined;
  const crumbs = open
    ? [{ label: "Crafts", onSelect: () => setOpen(null) }, { label: shown?.name ?? "…" }]
    : [{ label: "Crafts" }];
  const menu = [
    { label: "Refresh", icon: RefreshCw, onSelect: () => setAgain((count) => count + 1) },
    ...(shown ? [{ label: "Ask Tara about it", icon: MessageSquare, onSelect: () => onText(`Tell me about ${shown.name} (${shown.country}) from the crafts archive.`) }] : []),
  ];

  return <ScrollArea className="flex-1">
    <AppBar slot={bar} crumbs={crumbs} menu={menu} />
    <div className="@container mx-auto w-full max-w-3xl space-y-3 p-4">
      {problem ? <p role="alert" className="text-sm text-destructive">{problem}</p> : null}
      {open ? (shown ? <CraftPage craft={shown} /> : <p className="text-sm text-muted-foreground">Loading…</p>) : <>
        <Input aria-label="Search crafts" placeholder="Search crafts, e.g. weaving, silver, batik" maxLength={200} value={query} onChange={(change) => setQuery(change.target.value)} />
        <div role="group" aria-label="Country" className="flex flex-wrap gap-1">
          <Button type="button" size="sm" variant={country === null ? "secondary" : "ghost"} aria-pressed={country === null} onClick={() => setCountry(null)}>All</Button>
          {countries.map((item) => <Button key={item.country} type="button" size="sm" variant={item.country === country ? "secondary" : "ghost"} aria-pressed={item.country === country} onClick={() => setCountry(item.country)}>
            {item.country} <span className="text-muted-foreground tabular-nums">{item.crafts}</span>
          </Button>)}
        </div>
        {!current && !problem ? <p className="text-sm text-muted-foreground">Loading…</p> : null}
        {current && !current.crafts.length ? <p className="text-sm text-muted-foreground">No craft matches.</p> : null}
        {current?.crafts.length ? <ul className="grid grid-cols-1 gap-3 @sm:grid-cols-2 @xl:grid-cols-3">
          {current.crafts.map((item) => <li key={item.id}>
            <button type="button" onClick={() => setOpen(item.id)} className="flex w-full flex-col overflow-hidden rounded-xl border border-border bg-card text-left outline-none hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring">
              <span className="block aspect-[4/3] w-full bg-muted">
                {/* eslint-disable-next-line @next/next/no-img-element -- a Wikimedia Commons file, credited on the craft's page */}
                {item.picture ? <img src={item.picture} alt="" loading="lazy" referrerPolicy="no-referrer" className="size-full object-cover" /> : null}
              </span>
              <span className="space-y-0.5 p-3">
                <span className="block text-sm font-medium">{item.name}</span>
                <span className="block text-xs text-muted-foreground">{item.country} · {item.pictures} pictures · {item.sources} sources</span>
                {item.sensitive ? <span className="flex items-center gap-1 text-xs text-muted-foreground"><TriangleAlert className="size-3.5" aria-hidden="true" /> May be sacred or restricted</span> : null}
              </span>
            </button>
          </li>)}
        </ul> : null}
        {current ? <p className="text-xs text-muted-foreground">{current.total === 1 ? "1 craft" : `${current.total} crafts`}. Pictures from Wikimedia Commons, each credited on its craft&apos;s page.</p> : null}
      </>}
    </div>
  </ScrollArea>;
}
