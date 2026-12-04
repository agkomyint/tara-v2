import type { Booking } from "@tara/sdk";

/** Names and notes come from other people: no control or direction characters may reach the terminal. */
export const clean = (text: string) => text.replace(/[\u0000-\u001f\u007f-\u009f‎‏‪-‮⁦-⁩]/g, " ");

export const when = (iso: string) =>
  new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));

export const bookingLine = (booking: Booking) =>
  `${when(booking.startsAt)}  ${clean(booking.title)}  (you are the ${booking.role})${booking.note ? `  "${clean(booking.note)}"` : ""}`;
