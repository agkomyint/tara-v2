/** Pure helpers for the Noise classifier app. The audio, WASM and ONNX parts live in the component. */

export const sigmoid = (x: number): number => 1 / (1 + Math.exp(-x));

/** In-place exponential moving average: `current = current * (1 - alpha) + next * alpha`. */
export function smoothInto(current: Float32Array, next: ArrayLike<number>, alpha = 0.6): Float32Array {
  for (let i = 0; i < current.length; i++) current[i] = current[i] * (1 - alpha) + next[i] * alpha;
  return current;
}

export type ScoredLabel = { label: string; pct: number };

/** Short display name: first alias, underscores to spaces. */
export function shortName(label: string): string {
  return label.split(",")[0].replace(/_/g, " ");
}

/** Top labels above the threshold, best first. `pct` is 0–100. */
export function topLabels(smoothed: ArrayLike<number>, labels: readonly string[], count: number, threshold: number): ScoredLabel[] {
  const hits: Array<{ i: number; p: number }> = [];
  for (let i = 0; i < smoothed.length; i++) {
    if (smoothed[i] > threshold) hits.push({ i, p: smoothed[i] });
  }
  return hits
    .sort((a, b) => b.p - a.p)
    .slice(0, count)
    .map((hit) => ({ label: shortName(labels[hit.i] ?? ""), pct: Math.round(hit.p * 100) }));
}

/** Badge groups, safety first. Same spirit as the TarSonic web app. */
export const NOISE_GROUPS: Array<{ label: string; test: RegExp }> = [
  { label: "🚨 Alarm/Siren", test: /siren|alarm|smoke detector|beep|buzzer|bell|ringtone|telephone/ },
  { label: "💥 Bang/Glass", test: /explosion|gunshot|bang|glass|shatter|smash|breaking/ },
  { label: "🗣 Human voice", test: /speech|conversation|narration|singing|choir|chant|shout|yell|whisper|talk|humming|vocal/ },
  { label: "🚗 Vehicle", test: /vehicle|car|engine|motor|truck|bus|train|aircraft|helicopter|traffic|horn/ },
  { label: "🎵 Music", test: /^music$|musical instrument|guitar|piano|synthesizer|pop music|rock music|hip hop|electronic music|orchestra|^song|jazz|techno|house music/ },
  { label: "🔇 Silence", test: /^silence$/ },
];

/** Strongest smoothed score in a group, for lighting its badge. */
export function groupLevel(smoothed: ArrayLike<number>, labels: readonly string[], test: RegExp): number {
  let top = 0;
  for (let i = 0; i < smoothed.length; i++) {
    if (test.test(labels[i]?.toLowerCase() ?? "") && smoothed[i] > top) top = smoothed[i];
  }
  return top;
}
