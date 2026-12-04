import type { Booking, BookingHost, User } from "@tara/sdk";
import { useCallback, useEffect, useState, type FormEvent } from "react";

import { api, errorText, when } from "./api";

type Open = { host: BookingHost; minutes: number; slots: string[] };

export function Bookings({ user, onSignOut }: { user: User; onSignOut: () => void }) {
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [handle, setHandle] = useState("");
  const [open, setOpen] = useState<Open>();
  const [error, setError] = useState("");

  const run = useCallback(async (action: () => Promise<void>) => {
    setError("");
    try {
      await action();
    } catch (problem) {
      setError(errorText(problem));
    }
  }, []);
  const refresh = useCallback(async () => setBookings(await api.booking.list()), []);
  useEffect(() => {
    void run(refresh);
  }, [run, refresh]);

  async function show(minutes?: number) {
    const name = handle.trim();
    const host = await api.booking.host(name);
    const length = minutes ?? host.lengths[0] ?? 30;
    setOpen({ host, minutes: length, slots: (await api.booking.slots(name, length)).slots });
  }
  const find = (event: FormEvent) => {
    event.preventDefault();
    void run(() => show());
  };
  const book = (slot: string) =>
    run(async () => {
      if (!open) return;
      await api.booking.book(open.host.handle, { startsAt: slot, minutes: open.minutes });
      setOpen(undefined);
      await refresh();
    });
  const cancel = (id: string) =>
    run(async () => {
      await api.booking.cancel(id);
      await refresh();
    });

  return (
    <>
      <div className="row">
        <span>{user.email}</span>
        <button onClick={onSignOut}>Sign out</button>
      </div>
      <h1>Bookings</h1>
      {bookings.length === 0 ? <p>Nothing booked.</p> : (
        <ul>
          {bookings.map((booking) => (
            <li key={booking.id}>
              <span>{when(booking.startsAt)} · {booking.title}</span>
              <button onClick={() => cancel(booking.id)}>Cancel booking</button>
            </li>
          ))}
        </ul>
      )}
      <h2>Book a time</h2>
      <form className="row" onSubmit={find}>
        <input aria-label="Booking page handle" placeholder="Booking page handle" value={handle} onChange={(event) => setHandle(event.target.value)} required />
        <button type="submit">Show times</button>
      </form>
      {open ? (
        <>
          <p>{open.host.title} with {open.host.name}</p>
          <div className="row">
            {open.host.lengths.map((length) => (
              <button key={length} aria-pressed={length === open.minutes} onClick={() => run(() => show(length))}>{length} min</button>
            ))}
          </div>
          <p>Choose a time to book it ({open.minutes} min).</p>
          <div className="row">
            {open.slots.length === 0 ? <span>No open times this week.</span> : open.slots.map((slot) => <button key={slot} onClick={() => book(slot)}>{when(slot)}</button>)}
          </div>
        </>
      ) : null}
      {error ? <p role="alert" className="error">{error}</p> : null}
    </>
  );
}
