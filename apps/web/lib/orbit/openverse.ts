/**
 * Wallpapers from Openverse, openly licensed pictures that need no key. The browser asks it directly,
 * so each person has their own allowance; it sees the words searched and their address, nothing of their account.
 */
const API = "https://api.openverse.org/v1/images/";

export type FoundPhoto = {
  id: string;
  /** What to say next to the picture, as its licence asks. */
  credit: PhotoCredit;
  thumb: string;
};

export type PhotoCredit = { title: string; creator: string; license: string; page: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const text = (value: unknown, otherwise: string) => (typeof value === "string" && value.trim() ? value.trim().slice(0, 120) : otherwise);

/** Reads a credit written by strangers, or saved earlier. Null unless it links to a web page. */
export function parseCredit(value: unknown): PhotoCredit | null {
  const from = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  const page = typeof from.page === "string" && from.page.startsWith("https://") ? from.page.slice(0, 500) : null;
  return page ? { title: text(from.title, "Photo"), creator: text(from.creator, "Unknown"), license: text(from.license, "Open licence"), page } : null;
}

export function parsePhotos(body: unknown): FoundPhoto[] {
  const results = (body as { results?: unknown } | null)?.results;
  if (!Array.isArray(results)) return [];
  return results.flatMap((entry: Record<string, unknown> | null) => {
    const id = typeof entry?.id === "string" && UUID.test(entry.id) ? entry.id : null;
    const license = text(entry?.license, "");
    const name = license === "cc0" ? "CC0" : license === "pdm" ? "Public domain" : `CC ${license.toUpperCase()} ${text(entry?.license_version, "")}`.trim();
    const credit = parseCredit({ title: entry?.title, creator: entry?.creator, license: name, page: entry?.foreign_landing_url });
    // The picture's address is made here, so a result cannot point the browser anywhere else.
    return id && credit ? [{ id, credit, thumb: `${API}${id}/thumb/` }] : [];
  });
}

export async function searchPhotos(query: string, signal?: AbortSignal) {
  // Only licences that allow resizing and any use; tall pictures suit the panel.
  const params = new URLSearchParams({ q: query, license: "cc0,pdm,by", aspect_ratio: "tall", mature: "false", page_size: "12" });
  const answer = await fetch(`${API}?${params}`, { signal, credentials: "omit", referrerPolicy: "no-referrer" });
  if (answer.status === 429) throw new Error("Too many searches for now. Try again later.");
  if (!answer.ok) throw new Error("Photo search is not answering. Try again.");
  return parsePhotos(await answer.json());
}

export async function fetchPhoto(photo: FoundPhoto) {
  const answer = await fetch(`${photo.thumb}?full_size=true`, { credentials: "omit", referrerPolicy: "no-referrer" });
  if (!answer.ok) throw new Error("That photo could not be fetched. Try another.");
  return answer.blob();
}
