"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowLeft, PenLine, RefreshCw, Search, User } from "lucide-react";

import { AppBar } from "@/components/panel/app-bar";
import { useAct } from "@/components/panel/use-act";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Textarea } from "@/components/ui/textarea";
import { errorText } from "@/lib/api";
import { KINDS, lines, reviewsClient, stars, type Item, type Kind, type Review } from "@/lib/reviews/client";
import { usePanelStore } from "@/stores/panel-store";
import { useWorkspaceStore } from "@/stores/workspace-store";

/** What a new review starts with when it is written from a thing's page. */
type About = Pick<Item, "kind" | "name" | "place">;
type Form = { review?: Review; about?: About };

const SELECT = "h-9 w-full rounded-lg border border-input bg-background px-2 text-sm capitalize outline-none focus-visible:ring-2 focus-visible:ring-ring";

/** Reviews in Orbit: what members wrote, one page per reviewed thing, and your own. */
export function ReviewsApp({ bar }: { bar: HTMLElement | null }) {
  const viewer = useWorkspaceStore((state) => state.viewer.status);
  const item = usePanelStore((state) => state.item);
  const setItem = usePanelStore((state) => state.setItem);
  const pathname = usePathname();
  const [form, setForm] = useState<Form>();

  if (viewer === "loading") return <p className="p-4 text-sm text-muted-foreground">Loading…</p>;
  if (viewer !== "user") return <p className="p-4 text-sm text-muted-foreground">
    <Link href={`/login?next=${encodeURIComponent(pathname)}`} className="text-foreground underline underline-offset-2">Sign in</Link> to read and write reviews.
  </p>;
  if (form) return <ReviewForm {...form} onBack={() => setForm(undefined)} onSaved={(next) => { setForm(undefined); setItem(next); }} />;
  return <List key={item ?? "all"} item={item} bar={bar} onForm={setForm} />;
}

function List({ item, bar, onForm }: { item: string | null; bar: HTMLElement | null; onForm: (form: Form) => void }) {
  const changed = usePanelStore((state) => state.changed);
  const looking = usePanelStore((state) => state.active === "reviews");
  const setItem = usePanelStore((state) => state.setItem);
  const [typed, setTyped] = useState("");
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<Kind | "">("");
  const [again, setAgain] = useState(0);
  const [loaded, setLoaded] = useState<{ about?: Item; reviews: Review[] }>();
  const [loadProblem, setLoadProblem] = useState<string | null>(null);
  const reload = () => setAgain((count) => count + 1);

  useEffect(() => {
    if (!looking) return;
    let stale = false;
    const load = item === null ? reviewsClient.search(query, kind).then((reviews) => ({ reviews }))
      : item === "" ? reviewsClient.mine().then((reviews) => ({ reviews }))
        : reviewsClient.read(item).then(({ item: about, reviews }) => ({ about, reviews }));
    load.then(
      (found) => { if (!stale) { setLoaded(found); setLoadProblem(null); } },
      (failure) => { if (!stale) { setLoaded(undefined); setLoadProblem(errorText(failure)); } },
    );
    return () => { stale = true; };
  }, [item, query, kind, looking, changed, again]);

  const about = loaded?.about;
  const search = (submit: FormEvent) => {
    submit.preventDefault();
    setQuery(typed.trim());
    reload();
  };

  return <ScrollArea className="flex-1">
    <AppBar slot={bar} menu={[
      { label: "My reviews", icon: User, onSelect: () => setItem("") },
      { label: "Refresh", icon: RefreshCw, onSelect: reload },
    ]}>
      <Button type="button" size="xs" variant="accent" onClick={() => onForm({ about })}><PenLine aria-hidden="true" />Write</Button>
    </AppBar>
    <div className="mx-auto w-full max-w-md space-y-3 p-4">
      {item === null ? <form onSubmit={search} className="flex gap-2">
        <Input aria-label="Search reviews" placeholder="Search reviews" maxLength={200} value={typed} onChange={(change) => setTyped(change.target.value)} />
        <select aria-label="Kind" className={`${SELECT} w-28`} value={kind} onChange={(change) => setKind(change.target.value as Kind | "")}>
          <option value="">All</option>
          {KINDS.map((name) => <option key={name} value={name}>{name}</option>)}
        </select>
        <Button type="submit" size="icon" variant="outline" aria-label="Search"><Search aria-hidden="true" /></Button>
      </form> : <div className="flex items-center gap-1">
        <Button type="button" size="icon-xs" variant="ghost" aria-label="Back to all reviews" onClick={() => setItem(null)}><ArrowLeft aria-hidden="true" /></Button>
        <h3 className="min-w-0 truncate text-sm font-medium">{item === "" ? "My reviews" : about?.name ?? "Reviews"}</h3>
      </div>}
      {about ? <p className="text-sm text-muted-foreground">
        <span className="capitalize">{about.kind}</span>{about.place ? ` · ${about.place}` : ""} · <span aria-hidden="true">{stars(about.average)}</span> {about.average.toFixed(1)} from {about.count === 1 ? "1 review" : `${about.count} reviews`}
      </p> : null}
      {loadProblem ? <p role="alert" className="text-sm text-destructive">{loadProblem}</p> : null}
      {!loaded && !loadProblem ? <p className="text-sm text-muted-foreground">Loading…</p> : null}
      {loaded && !loaded.reviews.length ? <p className="text-sm text-muted-foreground">
        {item === "" ? "You have not written a review. Tell Tara how something was, or press Write." : query || kind ? "Nothing matches." : "No reviews yet."}
      </p> : null}
      <ul className="space-y-2">
        {loaded?.reviews.map((review) => <Card key={review.id} review={review} onItem={item ? undefined : () => setItem(review.item)} onEdit={() => onForm({ review })} onDone={reload} />)}
      </ul>
    </div>
  </ScrollArea>;
}

function Card({ review, onItem, onEdit, onDone }: { review: Review; onItem?: () => void; onEdit: () => void; onDone: () => void }) {
  const { busy, problem, act } = useAct(onDone);
  const [report, setReport] = useState<"asking" | "sent">();
  const when = new Date(review.createdAt).toLocaleDateString([], { year: "numeric", month: "short", day: "numeric" });

  return <li className="space-y-1 rounded-xl border border-border bg-card p-3 text-sm">
    {onItem && review.status === "live"
      ? <button type="button" onClick={onItem} className="block max-w-full truncate rounded text-left text-xs text-muted-foreground underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">{review.itemName}{review.place ? ` · ${review.place}` : ""}</button>
      : onItem ? <p className="truncate text-xs text-muted-foreground">{review.itemName}{review.place ? ` · ${review.place}` : ""}</p> : null}
    <p className="font-medium break-words">{review.title}</p>
    <p className="text-xs text-muted-foreground">
      <span aria-label={`${review.stars} of 5 stars`} className="text-foreground">{stars(review.stars)}</span> · {review.author.name} · {when}
      {review.price ? ` · paid ${review.price.amount} ${review.price.currency}` : ""}
    </p>
    <p className="break-words whitespace-pre-wrap">{review.body}</p>
    {review.pros.length ? <p className="text-xs break-words text-muted-foreground">Good: {review.pros.join(" · ")}</p> : null}
    {review.cons.length ? <p className="text-xs break-words text-muted-foreground">Bad: {review.cons.join(" · ")}</p> : null}
    {review.status === "hidden" ? <p className="text-xs text-destructive">Hidden after reports. Only you can see it.</p> : null}
    {review.status === "archived" ? <p className="text-xs text-muted-foreground">Taken down. Only you can see it.</p> : null}
    {problem ? <p role="alert" className="text-xs text-destructive">{problem}</p> : null}
    <div className="flex gap-1">
      {review.mine ? <>
        <Button type="button" size="xs" variant="ghost" onClick={onEdit}>Edit</Button>
        {review.status === "hidden" ? null : <Button type="button" size="xs" variant="ghost" disabled={busy} onClick={() => void act(() => reviewsClient.update(review.id, { archived: review.status === "live" }))}>{review.status === "live" ? "Take down" : "Put back"}</Button>}
      </> : report === "sent" ? <p className="text-xs text-muted-foreground">Reported.</p>
        : <Button type="button" size="xs" variant="ghost" disabled={busy} onClick={() => {
          if (report !== "asking") return setReport("asking");
          void act(async () => { await reviewsClient.report(review.id); setReport("sent"); });
        }}>{report === "asking" ? "Press again to report" : "Report"}</Button>}
    </div>
  </li>;
}

function ReviewForm({ review, about, onBack, onSaved }: Form & { onBack: () => void; onSaved: (item: string) => void }) {
  const [kind, setKind] = useState<Kind>(review?.kind ?? about?.kind ?? "place");
  const [name, setName] = useState(review?.itemName ?? about?.name ?? "");
  const [place, setPlace] = useState(review?.place ?? about?.place ?? "");
  const [rating, setRating] = useState(String(review?.stars ?? ""));
  const [title, setTitle] = useState(review?.title ?? "");
  const [body, setBody] = useState(review?.body ?? "");
  const [pros, setPros] = useState(review?.pros.join("\n") ?? "");
  const [cons, setCons] = useState(review?.cons.join("\n") ?? "");
  const [amount, setAmount] = useState(String(review?.price?.amount ?? ""));
  const [currency, setCurrency] = useState(review?.price?.currency ?? "USD");
  // A review that already hides the name keeps doing so.
  const [anonymous, setAnonymous] = useState(review?.author.name === "Anonymous");
  const saved = useRef("");
  const { busy, problem, act } = useAct(() => onSaved(saved.current));
  /** The same until the fields change or the post worked. */
  const key = useRef<string | null>(null);
  const changed = () => { key.current = null; };
  const ready = Boolean(name.trim() && title.trim() && body.trim() && rating);

  const save = (submit: FormEvent) => {
    submit.preventDefault();
    if (busy || !ready) return;
    const fields = {
      kind, itemName: name.trim(), place: place.trim(), title: title.trim(), body: body.trim(), stars: Number(rating),
      pros: lines(pros), cons: lines(cons), price: amount ? { amount: Number(amount), currency: currency.trim() } : null, anonymous,
    };
    void act(async () => {
      if (review) {
        const { item, status } = await reviewsClient.update(review.id, fields);
        saved.current = status === "live" ? item : "";
        return;
      }
      key.current ??= crypto.randomUUID();
      saved.current = (await reviewsClient.post(fields, key.current)).item;
    });
  };

  return <ScrollArea className="flex-1">
    <form onSubmit={save} onChange={changed} className="mx-auto w-full max-w-md space-y-3 p-4">
      <div className="flex items-center gap-1">
        <Button type="button" size="icon-xs" variant="ghost" aria-label="Back to reviews" onClick={onBack}><ArrowLeft aria-hidden="true" /></Button>
        <h3 className="text-sm font-medium">{review ? "Edit review" : "New review"}</h3>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <select aria-label="Kind" className={SELECT} value={kind} onChange={(change) => setKind(change.target.value as Kind)}>
          {KINDS.map((option) => <option key={option} value={option}>{option}</option>)}
        </select>
        <select aria-label="Stars" required className={SELECT} value={rating} onChange={(change) => setRating(change.target.value)}>
          <option value="" disabled>Stars</option>
          {[5, 4, 3, 2, 1].map((count) => <option key={count} value={count}>{stars(count)}</option>)}
        </select>
      </div>
      <Input aria-label="Name of the thing" placeholder="What you are reviewing" maxLength={120} required autoFocus value={name} onChange={(change) => setName(change.target.value)} />
      <Input aria-label="Place" placeholder="City or area (optional)" maxLength={120} value={place} onChange={(change) => setPlace(change.target.value)} />
      <Input aria-label="Headline" placeholder="Headline" maxLength={120} required value={title} onChange={(change) => setTitle(change.target.value)} />
      <Textarea aria-label="Review" placeholder="How was it?" maxLength={4000} rows={5} required value={body} onChange={(change) => setBody(change.target.value)} />
      <Textarea aria-label="Good points" placeholder="Good points, one a line (optional)" rows={2} value={pros} onChange={(change) => setPros(change.target.value)} />
      <Textarea aria-label="Bad points" placeholder="Bad points, one a line (optional)" rows={2} value={cons} onChange={(change) => setCons(change.target.value)} />
      <div className="space-y-1">
        <Label htmlFor="review-price">Price paid (optional)</Label>
        <div className="grid grid-cols-[1fr_6rem] gap-2">
          <Input id="review-price" type="number" min={0.01} step={0.01} value={amount} onChange={(change) => setAmount(change.target.value)} />
          <Input aria-label="Currency" maxLength={3} value={currency} onChange={(change) => setCurrency(change.target.value.toUpperCase())} />
        </div>
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" className="accent-accent" checked={anonymous} onChange={(change) => setAnonymous(change.target.checked)} />
        Hide my name
      </label>
      {problem ? <p role="alert" className="text-sm text-destructive">{problem}</p> : null}
      <Button type="submit" size="sm" variant="accent" disabled={busy || !ready}>{busy ? "Saving…" : review ? "Save" : "Post"}</Button>
      {review ? null : <p className="text-xs text-muted-foreground">Every member can read it as soon as it is posted.</p>}
    </form>
  </ScrollArea>;
}
