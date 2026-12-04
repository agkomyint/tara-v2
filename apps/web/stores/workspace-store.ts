import type { User } from "@tara/sdk";
import { create } from "zustand";

import { chatTitle, parseSessions, storageKey, type ChatSession } from "@/lib/chat/sessions";
import { gatewayTransport, type ChatMessage, type ChatTransport } from "@/lib/chat/transport";

export type Viewer = { status: "loading" } | { status: "guest" } | { status: "user"; user: User } | { status: "error"; message: string };

type Storage = Pick<globalThis.Storage, "getItem" | "setItem">;

const MODEL_KEY = "tara:v2:model";

export type WorkspaceState = {
  viewer: Viewer;
  sessions: ChatSession[];
  /** Sessions with a reply on the way. */
  workingIds: string[];
  errors: Record<string, string | undefined>;
  /** The session started on `/chat`, so the sidebar can mark it. */
  startedChatId: string | null;
  newChatNonce: number;
  /** The chat model picked in this browser. */
  model: string | undefined;
  setModel: (model: string) => void;
  setViewer: (viewer: Viewer) => void;
  /** Returns the session the message went into. */
  send: (sessionId: string | null, text: string) => string;
  stop: (sessionId: string) => void;
  rename: (sessionId: string, title: string) => void;
  remove: (sessionId: string) => void;
  startNewChat: () => void;
  setStartedChat: (id: string | null) => void;
};

export function createWorkspaceStore({ transport, storage }: { transport: ChatTransport; storage: () => Storage | undefined }) {
  const running = new Map<string, AbortController>();

  return create<WorkspaceState>()((set, get) => {
    /** Writes the signed-in person's sessions. A full or blocked storage never breaks the chat. */
    const save = (sessions: ChatSession[], keep = true) => {
      set({ sessions });
      const { viewer } = get();
      if (!keep || viewer.status !== "user") return;
      try {
        storage()?.setItem(storageKey(viewer.user.id), JSON.stringify(sessions));
      } catch {}
    };
    const update = (id: string, change: (session: ChatSession) => ChatSession, keep = true) =>
      save(get().sessions.map((session) => (session.id === id ? change(session) : session)), keep);
    const idle = (id: string) => set({ workingIds: get().workingIds.filter((other) => other !== id) });

    async function answer(id: string, history: ChatMessage[], controller: AbortController) {
      const replyId = crypto.randomUUID();
      let text = "";
      try {
        for await (const piece of transport.reply(history, controller.signal, get().model)) {
          if (controller.signal.aborted) break;
          text += piece;
          const message: ChatMessage = { id: replyId, role: "assistant", text };
          // Kept in storage once the reply ends, not on every piece of it.
          update(id, (session) => ({ ...session, messages: [...session.messages.filter((other) => other.id !== replyId), message] }), false);
        }
      } catch (problem) {
        if (!controller.signal.aborted) set({ errors: { ...get().errors, [id]: problem instanceof Error ? problem.message : "Tara could not answer. Try again." } });
      }
      save(get().sessions);
      if (running.get(id) !== controller) return;
      running.delete(id);
      idle(id);
    }

    return {
      viewer: { status: "loading" },
      sessions: [],
      workingIds: [],
      errors: {},
      startedChatId: null,
      newChatNonce: 0,
      model: undefined,
      setModel: (model) => {
        set({ model });
        try {
          storage()?.setItem(MODEL_KEY, model);
        } catch {}
      },
      setViewer: (viewer) => {
        let sessions: ChatSession[] = [];
        if (viewer.status === "user") {
          try {
            sessions = parseSessions(storage()?.getItem(storageKey(viewer.user.id)) ?? null);
          } catch {}
        }
        let model = get().model;
        try {
          model ??= storage()?.getItem(MODEL_KEY) ?? undefined;
        } catch {}
        set({ viewer, sessions, model });
      },
      send: (sessionId, text) => {
        const id = sessionId ?? crypto.randomUUID();
        const clean = text.trim();
        if (!clean || get().workingIds.includes(id)) return id;
        const message: ChatMessage = { id: crypto.randomUUID(), role: "user", text: clean };
        const existing = get().sessions.find((session) => session.id === id);
        const session: ChatSession = existing
          ? { ...existing, updatedAt: new Date().toISOString(), messages: [...existing.messages, message] }
          : { id, title: chatTitle(clean), updatedAt: new Date().toISOString(), messages: [message] };
        save([session, ...get().sessions.filter((other) => other.id !== id)]);
        const controller = new AbortController();
        running.set(id, controller);
        set({ workingIds: [...get().workingIds, id], errors: { ...get().errors, [id]: undefined } });
        void answer(id, session.messages, controller);
        return id;
      },
      stop: (id) => {
        running.get(id)?.abort();
        running.delete(id);
        idle(id);
      },
      rename: (id, title) => {
        if (title.trim()) update(id, (session) => ({ ...session, title: title.trim().slice(0, 160) }));
      },
      remove: (id) => {
        get().stop(id);
        save(get().sessions.filter((session) => session.id !== id));
      },
      startNewChat: () => set({ startedChatId: null, newChatNonce: get().newChatNonce + 1 }),
      setStartedChat: (startedChatId) => set({ startedChatId }),
    };
  });
}

export const useWorkspaceStore = createWorkspaceStore({
  transport: gatewayTransport(),
  storage: () => (typeof window === "undefined" ? undefined : window.localStorage),
});
