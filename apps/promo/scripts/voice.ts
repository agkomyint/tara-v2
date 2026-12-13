// Makes the voiceover with ElevenLabs, one file per line of src/script.ts, and writes
// src/voice.json (each line's length and word times, for captions and timing).
// Reads ELEVENLABS_API_KEY (and ELEVENLABS_VOICE_ID, optional) from services/core/.env.local.
// Run: bun scripts/voice.ts
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { LINES } from "../src/script";

const env = Object.fromEntries(
  readFileSync(new URL("../../../services/core/.env.local", import.meta.url), "utf8")
    .split(/\r?\n/)
    .map((line) => line.match(/^\s*([A-Z0-9_]+)\s*=\s*"?(.*?)"?\s*$/))
    .filter((m): m is RegExpMatchArray => !!m)
    .map((m) => [m[1], m[2]]),
);
const key = env.ELEVENLABS_API_KEY;
if (!key) throw new Error("ELEVENLABS_API_KEY is not set in services/core/.env.local");
const voice = env.ELEVENLABS_VOICE_ID || "EXAVITQu4vr4xnSDxMaL"; // Sarah: confident, reassuring

const OUT = new URL("../public/audio/", import.meta.url);
mkdirSync(OUT, { recursive: true });

type Word = { text: string; start: number; end: number };
const result: Record<string, { seconds: number; words: Word[] }> = {};
const ids: string[] = [];

for (const [i, line] of LINES.entries()) {
  const res = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${voice}/with-timestamps?output_format=mp3_44100_128`, {
    method: "POST",
    headers: { "xi-api-key": key, "Content-Type": "application/json" },
    body: JSON.stringify({
      text: line.text,
      model_id: "eleven_multilingual_v2",
      voice_settings: { stability: 0.45, similarity_boost: 0.8, style: 0.25, use_speaker_boost: true },
      previous_text: LINES[i - 1]?.text,
      next_text: LINES[i + 1]?.text,
      previous_request_ids: ids.slice(-3),
    }),
  });
  if (!res.ok) throw new Error(`ElevenLabs said ${res.status} for "${line.id}": ${(await res.text()).slice(0, 300)}`);
  const id = res.headers.get("request-id");
  if (id) ids.push(id);
  const body = (await res.json()) as {
    audio_base64: string;
    alignment: { characters: string[]; character_start_times_seconds: number[]; character_end_times_seconds: number[] };
  };
  writeFileSync(new URL(`voice-${line.id}.mp3`, OUT), Buffer.from(body.audio_base64, "base64"));

  // Characters to words.
  const a = body.alignment;
  const words: Word[] = [];
  let cur: Word | null = null;
  for (let c = 0; c < a.characters.length; c++) {
    const ch = a.characters[c];
    if (/\s/.test(ch)) {
      if (cur) words.push(cur);
      cur = null;
      continue;
    }
    if (!cur) cur = { text: "", start: a.character_start_times_seconds[c], end: 0 };
    cur.text += ch;
    cur.end = a.character_end_times_seconds[c];
  }
  if (cur) words.push(cur);
  const seconds = a.character_end_times_seconds.at(-1) ?? 0;
  result[line.id] = { seconds, words };
  console.log(`voice-${line.id}.mp3  ${seconds.toFixed(2)}s`);
}

writeFileSync(new URL("../src/voice.json", import.meta.url), `${JSON.stringify(result, null, 2)}\n`);
console.log("wrote src/voice.json");
