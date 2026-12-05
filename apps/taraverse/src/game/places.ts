import { fromLatLon } from "./terrain";

/** Named places on the island (real coordinates). Story locations refer to these by key. */
export const PLACES = {
  hilo: { name: "Hilo", lat: 19.7241, lon: -155.0868 },
  kona: { name: "Kailua-Kona", lat: 19.64, lon: -155.9969 },
  waimea: { name: "Waimea", lat: 20.023, lon: -155.6717 },
  kawaihae: { name: "Kawaihae", lat: 20.0383, lon: -155.83 },
  hawi: { name: "Hāwī", lat: 20.2411, lon: -155.8331 },
  honokaa: { name: "Honokaʻa", lat: 20.0794, lon: -155.4664 },
  volcano: { name: "Volcano", lat: 19.4319, lon: -155.2336 },
  pahoa: { name: "Pāhoa", lat: 19.497, lon: -154.9469 },
  naalehu: { name: "Nāʻālehu", lat: 19.065, lon: -155.585 },
  maunakea: { name: "Mauna Kea", lat: 19.8207, lon: -155.4681, peak: true },
  maunaloa: { name: "Mauna Loa", lat: 19.4753, lon: -155.6083, peak: true },
  kilauea: { name: "Kīlauea", lat: 19.4069, lon: -155.2834, peak: true },
  pohakuloa: { name: "Pōhakuloa", lat: 19.7546, lon: -155.553 },
} as const;

export type PlaceKey = keyof typeof PLACES;

/** Map position (metres) of a named place. */
export function placeXZ(key: PlaceKey): { x: number; z: number } {
  const p = PLACES[key];
  return fromLatLon(p.lat, p.lon);
}

/** The closest named place to a map point, with its distance (m) and compass bearing (deg, 0 = north). */
export function nearestPlace(mx: number, mz: number): { key: PlaceKey; name: string; d: number; bearing: number } {
  let best: PlaceKey = "hilo";
  let bd = Infinity;
  for (const key of Object.keys(PLACES) as PlaceKey[]) {
    const p = placeXZ(key);
    const d = Math.hypot(p.x - mx, p.z - mz);
    if (d < bd) {
      bd = d;
      best = key;
    }
  }
  const p = placeXZ(best);
  const bearing = ((Math.atan2(p.x - mx, p.z - mz) * 180) / Math.PI + 360) % 360;
  return { key: best, name: PLACES[best].name, d: bd, bearing };
}

const POINTS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
/** "NE" etc. for a bearing in degrees. */
export const compassPoint = (deg: number) => POINTS[Math.round((((deg % 360) + 360) % 360) / 45) % 8]!;
