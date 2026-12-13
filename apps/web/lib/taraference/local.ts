/**
 * On-device AI: taraference's WebGPU engine, built from `taraference/crates/web` and served from
 * `public/taraference/`. The model is fetched by the browser straight from Hugging Face, kept in this browser's
 * Cache Storage, and run on this device's GPU. No prompt, reply or model byte goes to a Tara server.
 */

/** The JavaScript wasm-pack made (`taraference_web.d.ts`), as far as this app uses it. */
type Engine = {
  default: () => Promise<unknown>;
  inspect: (bytes: Uint8Array) => string;
  Text: { load: (bytes: Uint8Array, context: number) => Promise<Text> };
};

export type Text = {
  info: () => string;
  encode: (text: string) => Uint32Array;
  decode: (ids: Uint32Array) => string;
  chatPrompt: (messages: string) => string;
  isStop: (id: number) => boolean;
  reset: () => void;
  next: (ids: Uint32Array, temperature: number, topK: number, topP: number, repetitionPenalty: number) => Promise<number>;
  free: () => void;
};

/** What `inspect` says about a GGUF. */
export type About = { name: string | null; architecture: string | null; bytes: number; webgpu: boolean };

export type Message = { role: "user" | "assistant"; content: string };

/** Qwen2.5 0.5B Instruct, Q8_0 (Apache 2.0), pinned to one commit so the bytes never change under us. */
export const MODEL = {
  name: "Qwen2.5 0.5B Instruct",
  licence: "Apache 2.0",
  page: "https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct-GGUF",
  url: "https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct-GGUF/resolve/9217f5db79a29953eb74d5343926648285ec7e67/qwen2.5-0.5b-instruct-q8_0.gguf",
  bytes: 675_710_816,
} as const;

/** The most tokens a conversation holds (the engine's limit is 2048). */
export const CONTEXT = 2048;
/** The most a reply may add, kept free when older messages are dropped. */
export const REPLY_MAX = 512;

const CACHE = "taraference-models";
const ENGINE_URL = "/taraference/taraference_web.js";

let engine: Promise<Engine> | null = null;

/** Loads the wasm engine once per page. */
export function loadEngine(): Promise<Engine> {
  engine ??= (async () => {
    const mod = (await import(/* webpackIgnore: true */ /* turbopackIgnore: true */ ENGINE_URL)) as Engine;
    await mod.default();
    return mod;
  })();
  engine.catch(() => { engine = null; });
  return engine;
}

/** Why this browser cannot run the model, or null when it can. */
export function unsupported(): string | null {
  if (typeof navigator === "undefined" || !("gpu" in navigator)) return "This browser has no WebGPU. Use Chrome or Edge on a computer with a graphics card.";
  return null;
}

/** Whether the model is already saved in this browser. */
export async function isSaved(): Promise<boolean> {
  if (typeof caches === "undefined") return false;
  return Boolean(await (await caches.open(CACHE)).match(MODEL.url));
}

/** Forgets the saved model, freeing its space in this browser. */
export async function forget(): Promise<void> {
  if (typeof caches !== "undefined") await caches.delete(CACHE);
}

/** The model's bytes: from this browser's cache, or downloaded once and saved. `progress` gets 0 to 1. */
export async function modelBytes(progress: (done: number) => void, signal: AbortSignal): Promise<Uint8Array> {
  const cache = typeof caches === "undefined" ? null : await caches.open(CACHE);
  const saved = await cache?.match(MODEL.url);
  if (saved) {
    progress(1);
    return new Uint8Array(await saved.arrayBuffer());
  }
  const response = await fetch(MODEL.url, { signal });
  if (!response.ok || !response.body) throw new Error(`The model could not be downloaded (${response.status}).`);
  // Written into one buffer as it arrives, so the download is held once, not once per piece and again joined.
  const bytes = new Uint8Array(MODEL.bytes);
  const reader = response.body.getReader();
  let at = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (at + value.length > bytes.length) throw new Error("The model is not the expected size.");
    bytes.set(value, at);
    at += value.length;
    progress(at / bytes.length);
  }
  if (at !== bytes.length) throw new Error("The download stopped early. Try again.");
  // Saving can fail when the browser is short of space; the model still runs, it is only downloaded again next time.
  await cache?.put(MODEL.url, new Response(bytes, { headers: { "content-type": "application/octet-stream" } })).catch(() => undefined);
  return bytes;
}

/** Reads a GGUF's header: what it is and whether WebGPU here can run it. */
export async function inspect(bytes: Uint8Array): Promise<About> {
  return JSON.parse((await loadEngine()).inspect(bytes)) as About;
}

/** Puts a model on the GPU. The bytes may be dropped afterwards. */
export async function load(bytes: Uint8Array): Promise<Text> {
  return (await loadEngine()).Text.load(bytes, CONTEXT);
}

/**
 * Writes a reply to `messages`, calling `onText` with the whole reply so far. The conversation is fed again from
 * the start each time; the oldest messages are left out when it would not fit. Returns the reply and its speed.
 */
export async function reply(text: Text, messages: Message[], onText: (reply: string) => void, stopped: () => boolean): Promise<{ reply: string; tokens: number; perSecond: number }> {
  let kept = messages;
  let ids = text.encode(text.chatPrompt(JSON.stringify(kept)));
  while (ids.length > CONTEXT - REPLY_MAX && kept.length > 1) {
    kept = kept.slice(kept.length > 2 ? 2 : 1);
    ids = text.encode(text.chatPrompt(JSON.stringify(kept)));
  }
  if (ids.length > CONTEXT - REPLY_MAX) throw new Error("That message is too long for this model. Try a shorter one.");
  text.reset();
  const out: number[] = [];
  let used = ids.length;
  const start = performance.now();
  let first = 0;
  while (!stopped() && out.length < REPLY_MAX && used < CONTEXT) {
    const token = await text.next(ids, 0.7, 40, 0.9, 1.1);
    if (!first) first = performance.now();
    if (text.isStop(token)) break;
    out.push(token);
    used += 1;
    ids = Uint32Array.of(token);
    onText(text.decode(Uint32Array.from(out)));
  }
  const seconds = (performance.now() - (first || start)) / 1000;
  return { reply: text.decode(Uint32Array.from(out)), tokens: out.length, perSecond: seconds > 0 ? (out.length - 1) / seconds : 0 };
}
