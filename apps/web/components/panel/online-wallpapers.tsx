"use client";

import { useRef, useState } from "react";
import { Search } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { fetchPhoto, searchPhotos, type FoundPhoto, type PhotoCredit } from "@/lib/orbit/openverse";
import { shrink } from "@/lib/pictures";

type State = { at: "idle" } | { at: "searching" } | { at: "found"; photos: FoundPhoto[] } | { at: "failed"; message: string };

const message = (failure: unknown) => (failure instanceof TypeError ? "Photo search could not be reached. Check your connection." : failure instanceof Error ? failure.message : "Something went wrong.");

/** Search for a wallpaper online. Choosing one keeps a copy in this browser. */
export function OnlineWallpapers({ onChoose }: { onChoose: (photo: string, credit: PhotoCredit) => void }) {
  const [query, setQuery] = useState("");
  const [state, setState] = useState<State>({ at: "idle" });
  const [taking, setTaking] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const search = useRef<AbortController | null>(null);

  const find = async () => {
    if (!query.trim()) return;
    search.current?.abort();
    const mine = (search.current = new AbortController());
    setState({ at: "searching" });
    setProblem(null);
    try {
      const photos = await searchPhotos(query.trim(), mine.signal);
      if (!mine.signal.aborted) setState({ at: "found", photos });
    } catch (failure) {
      if (!mine.signal.aborted) setState({ at: "failed", message: message(failure) });
    }
  };
  const take = async (photo: FoundPhoto) => {
    setTaking(photo.id);
    setProblem(null);
    try {
      onChoose(await shrink(await fetchPhoto(photo)), photo.credit);
    } catch (failure) {
      setProblem(message(failure));
    }
    setTaking(null);
  };

  return <section aria-label="Online photos" className="space-y-2">
    <h3 className="text-sm font-medium">Online photos</h3>
    <form role="search" onSubmit={(event) => { event.preventDefault(); void find(); }} className="relative">
      <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
      <Input type="search" aria-label="Search online photos" placeholder="mountains, night sky…" autoComplete="off" value={query} onChange={(event) => setQuery(event.target.value)} className="h-9 rounded-full pl-9" />
    </form>
    <p className="text-xs text-muted-foreground">Press Enter to search. Your words go to Openverse.</p>
    {state.at === "searching" ? <div role="status" aria-label="Searching" className="grid grid-cols-4 gap-2">{[0, 1, 2, 3].map((at) => <div key={at} className="aspect-[3/4] rounded-lg bg-muted motion-safe:animate-pulse" />)}</div> : null}
    {state.at === "failed" ? <p role="status" className="text-sm text-muted-foreground">{state.message}</p> : null}
    {state.at === "found" && !state.photos.length ? <p role="status" className="text-sm text-muted-foreground">No photos found. Try other words.</p> : null}
    {state.at === "found" && state.photos.length ? <ul className="grid grid-cols-[repeat(auto-fill,minmax(4.5rem,1fr))] gap-2">
      {state.photos.map((photo) => <li key={photo.id}>
        <Button type="button" variant="ghost" disabled={taking !== null} aria-label={`Use ${photo.credit.title} by ${photo.credit.creator}`} title={`${photo.credit.title} by ${photo.credit.creator} (${photo.credit.license})`} onClick={() => void take(photo)} className={`aspect-[3/4] h-auto w-full rounded-lg bg-muted bg-cover bg-center p-0 hover:ring-2 hover:ring-ring ${taking === photo.id ? "motion-safe:animate-pulse" : ""}`} style={{ backgroundImage: `url("${photo.thumb}")` }} />
      </li>)}
    </ul> : null}
    {problem ? <p role="status" className="text-sm text-muted-foreground">{problem}</p> : null}
  </section>;
}
