"use client";

import type { BookingHost } from "@tara/sdk";
import Link from "next/link";
import { useEffect, useState } from "react";

import { SignedIn } from "@/components/account/signed-in";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { api, errorText } from "@/lib/api";
import { byDay, dayLabel, localZone, timeLabel } from "@/lib/booking-time";

function Picker({ handle }: { handle: string }) {
  const [host, setHost] = useState<BookingHost>();
  const [minutes, setMinutes] = useState(0);
  const [slots, setSlots] = useState<string[]>();
  const [picked, setPicked] = useState("");
  const [note, setNote] = useState("");
  const [booked, setBooked] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [round, setRound] = useState(0);

  useEffect(() => {
    api.booking.host(handle).then((found) => {
      setHost(found);
      setMinutes(found.lengths[0] ?? 30);
    }, (problem) => setError(errorText(problem)));
  }, [handle]);

  useEffect(() => {
    if (!minutes) return;
    let current = true;
    api.booking.slots(handle, minutes).then((result) => current && setSlots(result.slots), (problem) => current && setError(errorText(problem)));
    return () => {
      current = false;
    };
  }, [handle, minutes, round]);

  async function confirm() {
    setBusy(true);
    setError("");
    try {
      const booking = await api.booking.book(handle, { startsAt: picked, minutes, note });
      setBooked(booking.startsAt);
    } catch (problem) {
      setError(errorText(problem));
      // Someone else may have taken the time: show what is open now.
      setPicked("");
      setRound((value) => value + 1);
    } finally {
      setBusy(false);
    }
  }

  const alert = error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null;
  if (!host) return alert ?? <p className="text-sm text-muted-foreground">Loading…</p>;
  if (booked) {
    return (
      <p className="text-sm leading-6">
        Booked: {dayLabel(booked)} at {timeLabel(booked)} with {host.name}. <Link href="/calendar/booking" className="underline">See your bookings</Link>
      </p>
    );
  }
  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-lg font-medium">{host.title} with {host.name}</h2>
        {host.note ? <p className="mt-1 text-sm text-muted-foreground">{host.note}</p> : null}
        <p className="mt-1 text-sm text-muted-foreground">Times are in your zone, {localZone()}.</p>
      </div>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Meeting length">
        {host.lengths.map((length) => (
          <Button key={length} size="sm" variant={length === minutes ? "accent" : "outline"} aria-pressed={length === minutes} onClick={() => { setMinutes(length); setPicked(""); setSlots(undefined); }}>{length} min</Button>
        ))}
      </div>
      {!slots ? <p className="text-sm text-muted-foreground">Loading times…</p> : slots.length === 0 ? <p className="text-sm text-muted-foreground">No open times this week.</p> : byDay(slots).map(([day, times]) => (
        <section key={day} className="space-y-2">
          <h3 className="text-sm font-medium">{day}</h3>
          <div className="flex flex-wrap gap-2">
            {times.map((slot) => (
              <Button key={slot} size="sm" variant={slot === picked ? "accent" : "outline"} aria-pressed={slot === picked} onClick={() => setPicked(slot)}>{timeLabel(slot)}</Button>
            ))}
          </div>
        </section>
      ))}
      {picked ? (
        <div className="space-y-3 rounded-xl border border-border bg-card p-4">
          <Label htmlFor="note">Note for {host.name} (optional)</Label>
          <Textarea id="note" value={note} maxLength={1000} onChange={(event) => setNote(event.target.value)} />
          <Button variant="accent" disabled={busy} onClick={confirm}>Book {dayLabel(picked)}, {timeLabel(picked)}</Button>
        </div>
      ) : null}
      {alert}
    </div>
  );
}

export function BookingPicker({ handle }: { handle: string }) {
  return <SignedIn>{() => <Picker handle={handle} />}</SignedIn>;
}
