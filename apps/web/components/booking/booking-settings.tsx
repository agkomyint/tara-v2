"use client";

import type { Booking, BookingPageInput, User } from "@tara/sdk";
import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";

import { SignedIn } from "@/components/account/signed-in";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api, errorText } from "@/lib/api";
import { dayLabel, localZone, timeLabel } from "@/lib/booking-time";

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const LENGTHS = [15, 30, 45, 60, 90, 120];

const blank = (): BookingPageInput => ({
  handle: "", enabled: true, title: "Meeting", note: "", timezone: localZone(), lengths: [30], bufferMinutes: 0, noticeHours: 4, daysAhead: 30,
  hours: [1, 2, 3, 4, 5].map((day) => ({ day, start: "09:00", end: "17:00" })),
});

/** One window a day here. A page saved with several (from another app) keeps them until that day is changed. */
function Hours({ form, onChange }: { form: BookingPageInput; onChange: (hours: BookingPageInput["hours"]) => void }) {
  const set = (day: number, slot?: { start: string; end: string }) =>
    onChange([...form.hours.filter((item) => item.day !== day), ...(slot ? [{ day, ...slot }] : [])].sort((a, b) => a.day - b.day));
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium">Weekly hours ({form.timezone})</legend>
      {DAYS.map((name, day) => {
        const slot = form.hours.find((item) => item.day === day);
        return (
          <div key={name} className="flex flex-wrap items-center gap-2">
            <label className="flex w-32 items-center gap-2 text-sm">
              <input type="checkbox" checked={Boolean(slot)} onChange={(event) => set(day, event.target.checked ? { start: "09:00", end: "17:00" } : undefined)} />
              {name}
            </label>
            {slot ? (
              <>
                <Input type="time" aria-label={`${name} from`} className="w-32" value={slot.start} onChange={(event) => set(day, { start: event.target.value, end: slot.end })} />
                <Input type="time" aria-label={`${name} to`} className="w-32" value={slot.end} onChange={(event) => set(day, { start: slot.start, end: event.target.value })} />
              </>
            ) : null}
          </div>
        );
      })}
    </fieldset>
  );
}

function Settings({ user }: { user: User }) {
  const [form, setForm] = useState<BookingPageInput>();
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [saved, setSaved] = useState("");
  const [status, setStatus] = useState<{ ok?: string; error?: string }>({});

  useEffect(() => {
    api.booking.page().then((page) => {
      setForm(page ?? blank());
      setSaved(page?.enabled ? page.handle : "");
    }, (problem) => setStatus({ error: errorText(problem) }));
    api.booking.list().then(setBookings, (problem) => setStatus({ error: errorText(problem) }));
  }, [user.id]);

  if (!form) return status.error ? <p role="alert" className="text-sm text-destructive">{status.error}</p> : <p className="text-sm text-muted-foreground">Loading…</p>;
  const change = (patch: Partial<BookingPageInput>) => setForm({ ...form, ...patch });

  async function save(event: FormEvent) {
    event.preventDefault();
    setStatus({});
    try {
      const page = await api.booking.savePage(form!);
      setForm(page);
      setSaved(page.enabled ? page.handle : "");
      setStatus({ ok: "Saved." });
    } catch (problem) {
      setStatus({ error: errorText(problem) });
    }
  }
  async function cancel(id: string) {
    try {
      await api.booking.cancel(id);
      setBookings((current) => current.filter((item) => item.id !== id));
    } catch (problem) {
      setStatus({ error: errorText(problem) });
    }
  }

  return (
    <div className="space-y-10">
      <section className="space-y-3">
        <h2 className="text-lg font-medium">Upcoming</h2>
        {bookings.length === 0 ? <p className="text-sm text-muted-foreground">Nothing booked.</p> : (
          <ul className="space-y-2">
            {bookings.map((item) => (
              <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-card p-3 text-sm">
                <span>{dayLabel(item.startsAt)}, {timeLabel(item.startsAt)} · {item.title}{item.note ? ` · “${item.note}”` : ""}</span>
                <Button size="sm" variant="outline" onClick={() => cancel(item.id)}>Cancel booking</Button>
              </li>
            ))}
          </ul>
        )}
      </section>
      <form onSubmit={save} className="space-y-4">
        <h2 className="text-lg font-medium">Your booking page</h2>
        <div className="space-y-1.5">
          <Label htmlFor="handle">Address</Label>
          <Input id="handle" value={form.handle} onChange={(event) => change({ handle: event.target.value.toLowerCase() })} placeholder="your-name" required />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="title">Title</Label>
          <Input id="title" value={form.title} maxLength={80} onChange={(event) => change({ title: event.target.value })} required />
        </div>
        <fieldset className="flex flex-wrap gap-3">
          <legend className="mb-1.5 text-sm font-medium">Lengths (minutes)</legend>
          {LENGTHS.map((length) => (
            <label key={length} className="flex items-center gap-1.5 text-sm">
              <input type="checkbox" checked={form.lengths.includes(length)} onChange={(event) => change({ lengths: event.target.checked ? [...form.lengths, length].sort((a, b) => a - b) : form.lengths.filter((value) => value !== length) })} />
              {length}
            </label>
          ))}
        </fieldset>
        <Hours form={form} onChange={(hours) => change({ hours })} />
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={form.enabled} onChange={(event) => change({ enabled: event.target.checked })} />
          Open for booking
        </label>
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" variant="accent">Save</Button>
          {saved ? <Link href={`/book/${saved}`} className="text-sm underline">/book/{saved}</Link> : null}
        </div>
        {status.ok ? <p role="status" className="text-sm text-muted-foreground">{status.ok}</p> : null}
        {status.error ? <p role="alert" className="text-sm text-destructive">{status.error}</p> : null}
      </form>
    </div>
  );
}

export function BookingSettings() {
  return <SignedIn>{(user) => <Settings user={user} />}</SignedIn>;
}
