import { isOpen, TaraError, type ActionShow, type ChatReply, type ChatSummary, type ChatTurn, type ChatView, type TaraChat, type User } from "@tara/sdk";
import { create } from "zustand";

import { chatClient } from "@/lib/chat/client";
import { listModels, type Model } from "@/lib/chat/models";
import { changesArtifacts } from "@/lib/artifacts/client";
import { changesCalendar } from "@/lib/calendar/client";
import { changesReviews } from "@/lib/reviews/client";
import { changesMessages } from "@/lib/messages/client";
import { changesSpaces } from "@/lib/spaces/client";
import { pictureBudget, uploadPicture, type Picture } from "@/lib/pictures";
import { isWide, usePanelStore } from "@/stores/panel-store";

export type Viewer = { status: "loading" } | { status: "guest" } | { status: "user"; user: User } | { status: "error"; message: string };

type Storage = Pick<globalThis.Storage, "getItem" | "setItem">;

const MODEL_KEY = "tara:v2:model";

/** What is arriving right now for the open chat and is not saved yet. */
export type Live = { text: string; tool: string | null };

export type WorkspaceState = {
  viewer: Viewer;
  /** The person's chats as the server lists them. */
  sessions: ChatSummary[];
  chats: Record<string, ChatView | undefined>;
  live: Record<string, Live | undefined>;
  errors: Record<string, string | undefined>;
  /** Chats the server says are not this person's. */
  missing: Record<string, boolean | undefined>;
  /** The session started on `/chat`, so the sidebar can mark it. */
  startedChatId: string | null;
  newChatNonce: number;
  /** The chat model picked in this browser. */
  model: string | undefined;
  setModel: (model: string) => void;
  setViewer: (viewer: Viewer) => void;
  refresh: () => Promise<void>;
  /** Shows a chat and watches its reply. The returned function stops watching; the reply carries on. */
  open: (id: string) => () => void;
  /** `sent` resolves to what went wrong, or null once the server has the message. */
  send: (sessionId: string | null, text: string, pictures?: Picture[]) => { id: string; sent: Promise<string | null> };
  stop: (id: string) => Promise<void>;
  /** Answers a question or an approval. */
  answer: (id: string, turn: string, call: string, reply: ChatReply) => Promise<void>;
  rename: (id: string, title: string) => Promise<void>;
  remove: (id: string) => Promise<void>;
  startNewChat: () => void;
  setStartedChat: (id: string | null) => void;
};

type Options = {
  api: TaraChat;
  models: () => Promise<Model[]>;
  storage: () => Storage | undefined;
  /** How long to wait before watching again. */
  retryMs?: number;
  upload?: typeof uploadPicture;
  /** A tool a reply used has finished well. */
  onToolDone?: (name: string) => void;
  /** A tool asks for something to be opened. */
  onShow?: (show: ActionShow) => void;
};

export const isWorking = (view: ChatView | undefined) => view?.turns.some((turn) => isOpen(turn.status)) ?? false;

const isAsking = (turn: ChatTurn) => turn.status === "waiting" && turn.asks.some((ask) => ask.state === "open");

/** A reply is being made, so a new message waits. One waiting for the person does not count: they may move on. */
export const isBusy = (view: ChatView | undefined) => view?.turns.some((turn) => isOpen(turn.status) && !isAsking(turn)) ?? false;

const message = (problem: unknown) => (problem instanceof Error ? problem.message : "Tara could not do that. Try again.");

export function createWorkspaceStore({ api, models, storage, retryMs = 700, upload = uploadPicture, onToolDone, onShow }: Options) {
  // A stream read again repeats its events; the person is not pulled back to what they already left.
  const shown = new Set<string>();
  let watcher: { id: string; controller: AbortController } | null = null;
  const sending = new Map<string, Promise<string | null>>();
  const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  return create<WorkspaceState>()((set, get) => {
    const signedIn = () => get().viewer.status === "user";
    const fail = (id: string, problem: unknown) => set({ errors: { ...get().errors, [id]: message(problem) } });
    const patch = (id: string, change: Partial<ChatSummary>) => set({ sessions: get().sessions.map((session) => (session.id === id ? { ...session, ...change } : session)) });

    async function load(id: string, signal?: AbortSignal, live?: Live) {
      const view = await api.read(id, signal);
      if (signal?.aborted) return view;
      set({ chats: { ...get().chats, [id]: view }, missing: { ...get().missing, [id]: false }, ...(live ? { live: { ...get().live, [id]: live } } : {}) });
      patch(id, { title: view.title, working: isWorking(view), asking: view.turns.some(isAsking) });
      return view;
    }

    /** Follows one reply. True once it has ended; false when the stream closed first. */
    async function follow(id: string, turn: string, signal: AbortSignal) {
      const empty: Live = { text: "", tool: null };
      let live = empty;
      const show = (next: Live) => {
        live = next;
        set({ live: { ...get().live, [id]: next } });
      };
      show(empty);
      // The stream can go quiet without ending (a stalled SSE connection delivers nothing),
      // so a reply being made is read again now and then: anything finished shows up regardless.
      let lastRunningRead = 0;
      const timer = setInterval(() => {
        const view = get().chats[id];
        if (!view) return;
        // Subagents finish without a word on this stream.
        if (view.turns.some((other) => other.status === "waiting" && !isAsking(other))) {
          void load(id, signal).catch(() => {});
        } else if (view.turns.some((other) => other.status === "running") && Date.now() - lastRunningRead > 5000) {
          lastRunningRead = Date.now();
          void load(id, signal).catch(() => {});
        }
      }, 2000);
      try {
        for await (const event of api.events(turn, signal)) {
          if (signal.aborted) return false;
          if (event.type === "text") show({ ...live, text: live.text + event.text });
          else if (event.type === "tool") {
            show({ ...live, tool: event.status === "started" ? event.name : null });
            if (event.status === "done") onToolDone?.(event.name);
            if (event.show) {
              const key = `${turn}:${event.show.app}:${event.show.id}`;
              if (!shown.has(key)) {
                shown.add(key);
                onShow?.(event.show);
              }
            }
          }
          else if (event.type === "step") show(empty);
          else {
            await load(id, signal, empty);
            live = empty;
            if (event.type === "end") return true;
          }
        }
        return false;
      } finally {
        clearInterval(timer);
      }
    }

    async function watch(id: string, signal: AbortSignal) {
      // A message still on its way: the chat may not exist yet. If it fails there is nothing to watch.
      if (await sending.get(id)) return;
      let failures = 0;
      while (!signal.aborted && failures < 20) {
        try {
          const view = await load(id, signal);
          const turn = view.turns.find((other) => isOpen(other.status));
          if (!turn || signal.aborted) return;
          if (!(await follow(id, turn.id, signal))) await pause(retryMs);
          failures = 0;
        } catch (problem) {
          if (signal.aborted) return;
          if (problem instanceof TaraError && problem.status === 404) return set({ missing: { ...get().missing, [id]: true } });
          if (++failures >= 3) fail(id, problem);
          await pause(Math.min(failures, 5) * retryMs);
        }
      }
    }

    function start(id: string) {
      watcher?.controller.abort();
      const controller = new AbortController();
      watcher = { id, controller };
      void watch(id, controller.signal);
    }

    return {
      viewer: { status: "loading" },
      sessions: [],
      chats: {},
      live: {},
      errors: {},
      missing: {},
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
        let model = get().model;
        try {
          model ??= storage()?.getItem(MODEL_KEY) ?? undefined;
        } catch {}
        watcher?.controller.abort();
        watcher = null;
        set({ viewer, model, sessions: [], chats: {}, live: {}, errors: {}, missing: {} });
        if (viewer.status === "user") void get().refresh();
      },
      refresh: async () => {
        if (!signedIn()) return;
        try {
          const sessions = await api.list();
          if (!signedIn()) return;
          // A message on its way is not on the server's list yet.
          const pending = get().sessions.filter((session) => sending.has(session.id) && !sessions.some((other) => other.id === session.id));
          set({ sessions: [...pending, ...sessions] });
        } catch {
          // The list stays as it was; the next refresh tries again.
        }
      },
      open: (id) => {
        start(id);
        // Sending restarts the watcher, so stop whichever one is on this chat.
        return () => {
          if (watcher?.id === id) watcher.controller.abort();
        };
      },
      send: (sessionId, text, pictures = []) => {
        const id = sessionId ?? crypto.randomUUID();
        const clean = text.trim();
        const view = get().chats[id];
        if ((!clean && !pictures.length) || sending.has(id) || isBusy(view)) return { id, sent: Promise.resolve("Wait for the reply, or stop it.") };
        const turn = crypto.randomUUID();
        const listed = get().sessions.find((session) => session.id === id);
        const base: ChatView = view ?? { id, title: listed?.title ?? (clean.slice(0, 64) || "New session"), messages: [], turns: [] };
        const shown: ChatView = {
          ...base,
          messages: [...base.messages, { id: turn, turn, role: "user", text: clean, tools: [], ...(pictures.length ? { images: pictures.map((picture) => picture.url) } : {}) }],
          turns: [...base.turns, { id: turn, status: "queued", error: null, agents: [], asks: [] }],
        };
        set({
          chats: { ...get().chats, [id]: shown },
          sessions: [{ id, title: base.title, updated_at: new Date().toISOString(), working: true, asking: false }, ...get().sessions.filter((session) => session.id !== id)],
          errors: { ...get().errors, [id]: undefined },
          missing: { ...get().missing, [id]: false },
        });

        const post = async () => {
          const model = get().model ?? (await models())[0]?.id;
          if (!model) throw new Error("No model is available right now.");
          const images = await Promise.all(pictures.map((picture) => upload(picture.url, pictureBudget(pictures.length))));
          const body = { id: turn, text: clean, model, ask: true, ...(images.length ? { images } : {}) };
          try {
            await api.send(id, body);
          } catch (problem) {
            if (problem instanceof TaraError && problem.status < 500) throw problem;
            // Only the answer may have been lost. The same id cannot add the message twice.
            await api.send(id, body);
          }
        };
        const sent = post().then(
          () => null,
          (problem: unknown) => {
            const others = get().sessions.filter((session) => session.id !== id);
            set({ chats: { ...get().chats, [id]: view }, sessions: listed ? [listed, ...others] : others, errors: { ...get().errors, [id]: message(problem) } });
            return message(problem);
          },
        );
        sending.set(id, sent);
        void sent.then((problem) => {
          sending.delete(id);
          if (problem) return;
          if (watcher?.id === id && !watcher.controller.signal.aborted) start(id);
          void get().refresh();
        });
        return { id, sent };
      },
      stop: async (id) => {
        if (await sending.get(id)) return;
        try {
          for (const turn of get().chats[id]?.turns ?? []) if (isOpen(turn.status)) await api.stop(turn.id);
        } catch (problem) {
          fail(id, problem);
        }
      },
      answer: async (id, turn, call, reply) => {
        set({ errors: { ...get().errors, [id]: undefined } });
        try {
          await api.answer(turn, call, reply);
        } catch (problem) {
          fail(id, problem);
        }
        // Either way the server knows how things stand now: answered, or closed from somewhere else.
        await load(id).catch(() => {});
        if (watcher?.id === id && !watcher.controller.signal.aborted) start(id);
      },
      rename: async (id, title) => {
        const clean = title.trim().slice(0, 160);
        if (!clean) return;
        patch(id, { title: clean });
        const view = get().chats[id];
        if (view) set({ chats: { ...get().chats, [id]: { ...view, title: clean } } });
        try {
          await api.rename(id, clean);
        } catch (problem) {
          fail(id, problem);
          await get().refresh();
        }
      },
      remove: async (id) => {
        if (watcher?.id === id) watcher.controller.abort();
        set({ sessions: get().sessions.filter((session) => session.id !== id), chats: { ...get().chats, [id]: undefined } });
        await sending.get(id);
        try {
          await api.remove(id);
        } catch (problem) {
          fail(id, problem);
          await get().refresh();
        }
      },
      startNewChat: () => set({ startedChatId: null, newChatNonce: get().newChatNonce + 1 }),
      setStartedChat: (startedChatId) => set({ startedChatId }),
    };
  });
}

export const useWorkspaceStore = createWorkspaceStore({
  api: chatClient,
  models: () => listModels(),
  storage: () => (typeof window === "undefined" ? undefined : window.localStorage),
  onToolDone: (name) => {
    if (changesArtifacts(name)) usePanelStore.getState().artifactsChanged();
    if (changesSpaces(name)) usePanelStore.getState().spacesChanged();
    if (changesMessages(name)) usePanelStore.getState().messagesChanged();
    if (changesCalendar(name)) usePanelStore.getState().calendarChanged();
    if (changesReviews(name)) usePanelStore.getState().reviewsChanged();
  },
  onShow: (show) => usePanelStore.getState().reveal(show, isWide()),
});
