/**
 * A signed-in person's chats on the core. Replies are made on the server: sending only saves the message, and
 * `events` only watches, so closing the app changes nothing. Only `stop` ends a reply.
 */
import type { ActionShow } from "./apps";
import { TaraError } from "./index";

export type TurnStatus = "queued" | "running" | "waiting" | "done" | "failed" | "stopped";
/** `asking`: a reply is waiting for this person. */
export type ChatSummary = { id: string; title: string; updated_at: string; working: boolean; asking: boolean };
export type ChatArtifact = { id: string; title: string; version: number };
export type ChatMessage = { id: string; turn: string; role: "user" | "assistant"; text: string; tools: string[]; images?: string[]; artifacts?: ChatArtifact[] };
export type ChatAgent = { id: string; status: TurnStatus; task: string | null };
/** Something the reply needs from the person: an answer, or a yes before it does something. */
export type ChatAsk = { call: string; state: "open" | "answered" | "allowed" | "denied" | "missed"; answer?: string } & (
  | { kind: "question"; question: string; options: string[] }
  | { kind: "approval"; tool: string; arguments: unknown }
);
export type ChatReply = { text: string } | { allow: boolean };
export type ChatTurn = { id: string; status: TurnStatus; error: string | null; agents: ChatAgent[]; asks: ChatAsk[] };
export type ChatView = { id: string; title: string; messages: ChatMessage[]; turns: ChatTurn[] };
export type ChatEvent =
  | { type: "text"; text: string }
  /** `show`: what a screen should open now that the call went well. */
  | { type: "tool"; name: string; status: "started" | "done" | "failed"; show?: ActionShow }
  /** Subagents were started. */
  | { type: "agents" }
  /** The person is asked something. */
  | { type: "asks" }
  /** A step starts: drop text that was not saved. */
  | { type: "step" }
  /** What was streamed is now in the chat: read it again. */
  | { type: "saved" }
  | { type: "end"; status: TurnStatus; error: string | null };

export const isOpen = (status: TurnStatus) => status === "queued" || status === "running" || status === "waiting";

/** A file the person uploaded: its storage key, and — for images — a data URI the model reads. */
export type ChatUpload = { key: string; url?: string };
export type TaraChatOptions = {
  /** Empty for the website itself. */
  baseUrl: string;
  /** The short-lived token the core accepts. */
  token: () => Promise<string>;
  fetch?: (input: string, init?: RequestInit) => Promise<Response>;
};

export function createTaraChat({ baseUrl, token, fetch: send = (input, init) => fetch(input, init) }: TaraChatOptions) {
  const base = baseUrl.replace(/\/+$/, "");

  async function request(path: string, method = "GET", body?: unknown, signal?: AbortSignal) {
    const headers: Record<string, string> = { authorization: `Bearer ${await token()}` };
    if (body !== undefined) headers["content-type"] = "application/json";
    const response = await send(`${base}${path}`, { method, headers, signal, body: body === undefined ? undefined : JSON.stringify(body) });
    if (!response.ok) {
      const failure = (await response.json().catch(() => null)) as { error?: string | { message?: string } } | null;
      const message = typeof failure?.error === "string" ? failure.error : failure?.error?.message;
      throw new TaraError(response.status, message ?? `Request failed (${response.status})`);
    }
    return response;
  }

  const chat = (id: string) => `/v1/chats/${encodeURIComponent(id)}`;

  return {
    /** The models a message can name, best first. */
    models: async () =>
      ((await (await request("/v1/models")).json()) as { data: { id: string; kind?: string }[] }).data.filter((model) => !model.kind || model.kind === "chat"),
    list: async (search = "", signal?: AbortSignal) =>
      ((await (await request(`/v1/chats?q=${encodeURIComponent(search)}`, "GET", undefined, signal)).json()) as { chats: ChatSummary[] }).chats,
    read: async (id: string, signal?: AbortSignal) => (await (await request(chat(id), "GET", undefined, signal)).json()) as ChatView,
    /**
     * `id` is chosen by the caller: sending the same one again adds nothing. A new `chatId` starts a chat.
     * Set `ask` only if the app shows questions and approvals; without it Tara is not offered what needs them.
     * A new message closes anything still waiting to be answered.
     */
    send: async (chatId: string, message: { id: string; text: string; model: string; ask?: boolean; images?: ChatUpload[] }) =>
      void (await request(`${chat(chatId)}/turns`, "POST", message)),
    /** What the session had open in Orbit, as the app that saved it wrote it; null when nothing was. */
    orbit: async (id: string) => ((await (await request(`${chat(id)}/orbit`)).json()) as { orbit: unknown }).orbit,
    saveOrbit: async (id: string, view: object) => void (await request(`${chat(id)}/orbit`, "PUT", view)),
    rename: async (id: string, title: string) => void (await request(chat(id), "PATCH", { title })),
    remove: async (id: string) => void (await request(chat(id), "DELETE")),
    stop: async (turn: string) => void (await request(`/v1/turns/${encodeURIComponent(turn)}/stop`, "POST")),
    /** The first answer counts; sending the same one again changes nothing. */
    answer: async (turn: string, call: string, reply: ChatReply) =>
      void (await request(`/v1/turns/${encodeURIComponent(turn)}/calls/${encodeURIComponent(call)}`, "POST", reply)),
    /** A reply as it is made, from its start. It can end without an `end` event; read the chat and watch again. */
    async *events(turn: string, signal?: AbortSignal): AsyncGenerator<ChatEvent> {
      const response = await request(`/v1/turns/${encodeURIComponent(turn)}/events`, "GET", undefined, signal);
      if (!response.body) return;
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let pending = "";
      try {
        while (true) {
          const chunk = await reader.read();
          if (chunk.done) return;
          pending += decoder.decode(chunk.value, { stream: true });
          const lines = pending.split("\n");
          pending = lines.pop() ?? "";
          for (const line of lines) {
            const event = line.startsWith("data:") ? parse(line.slice(5).trim()) : null;
            if (event) yield event;
          }
        }
      } finally {
        void reader.cancel().catch(() => {});
      }
    },
  };
}

function parse(data: string): ChatEvent | null {
  try {
    return JSON.parse(data) as ChatEvent;
  } catch {
    return null;
  }
}

export type TaraChat = ReturnType<typeof createTaraChat>;
