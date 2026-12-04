/** Chat sessions as this browser keeps them, until the API stores them. */
import type { ChatMessage } from "./transport";

export type ChatSession = { id: string; title: string; updatedAt: string; messages: ChatMessage[] };

export const storageKey = (userId: string) => `tara:v2:chats:${userId}`;

export function chatTitle(prompt: string) {
  const title = prompt.replace(/\s+/g, " ").trim().replace(/[?!.]+$/, "");
  const short = title.length <= 64 ? title : `${cutAtWord(title.slice(0, 61).trimEnd())}…`;
  return short.charAt(0).toLocaleUpperCase() + short.slice(1) || "New session";
}

const cutAtWord = (text: string) => (text.lastIndexOf(" ") > 40 ? text.slice(0, text.lastIndexOf(" ")) : text);

/** Stored text is not trusted: anything that is not a session is dropped. */
export function parseSessions(raw: string | null): ChatSession[] {
  if (!raw) return [];
  try {
    const value: unknown = JSON.parse(raw);
    return Array.isArray(value) ? value.filter(isSession) : [];
  } catch {
    return [];
  }
}

function isSession(value: unknown): value is ChatSession {
  const session = value as ChatSession | null;
  return typeof session?.id === "string" && typeof session.title === "string" && typeof session.updatedAt === "string"
    && Array.isArray(session.messages)
    && session.messages.every((message) => typeof message?.id === "string" && typeof message.text === "string" && (message.role === "user" || message.role === "assistant"));
}

export const newestFirst = (sessions: readonly ChatSession[]) => [...sessions].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

/** Sessions whose title or messages hold every word of the query. */
export function searchSessions(sessions: readonly ChatSession[], query: string): ChatSession[] {
  const words = query.toLocaleLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  return newestFirst(sessions).filter((session) => {
    const text = `${session.title}\n${session.messages.map((message) => message.text).join("\n")}`.toLocaleLowerCase();
    return words.every((word) => text.includes(word));
  });
}
