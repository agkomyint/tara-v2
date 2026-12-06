import { DEFAULT_THREAD_STYLE, threadStyle, type TaraChat, type ThreadStyle } from "@tara/sdk";
import { create } from "zustand";

import { chatClient } from "@/lib/chat/client";

const CACHE = "tara:v2:chat-style";
type Storage = Pick<globalThis.Storage, "getItem" | "setItem">;

export type ChatStyleState = {
  style: ThreadStyle;
  /** Of the last change made here. */
  status: "idle" | "saving" | "saved" | "failed";
  /** Reads what the account saved, showing what this browser last saw until then. */
  load(account: string): Promise<void>;
  change(changes: Partial<ThreadStyle>): Promise<void>;
};

export function createChatStyleStore({ api, storage }: { api: Pick<TaraChat, "style" | "saveStyle">; storage: () => Storage | undefined }) {
  let owner: string | null = null;
  // Saves go one at a time, in the order the person made them.
  let queue: Promise<unknown> = Promise.resolve();
  let unsaved = 0;
  // Counts changes, so a read that started before one cannot undo it.
  let changed = 0;

  const remember = (style: ThreadStyle) => {
    try {
      storage()?.setItem(CACHE, JSON.stringify({ owner, style }));
    } catch {
      /* private mode: nothing is cached */
    }
  };
  const remembered = (account: string) => {
    try {
      const cached = JSON.parse(storage()?.getItem(CACHE) ?? "null") as { owner?: string; style?: unknown } | null;
      return cached?.owner === account ? threadStyle(cached.style) : DEFAULT_THREAD_STYLE;
    } catch {
      return DEFAULT_THREAD_STYLE;
    }
  };

  return create<ChatStyleState>((set, get) => ({
    style: DEFAULT_THREAD_STYLE,
    status: "idle",
    load: async (account) => {
      if (owner !== account) {
        owner = account;
        set({ style: remembered(account), status: "idle" });
      }
      const before = changed;
      try {
        const style = await api.style();
        if (owner !== account || changed !== before || unsaved) return;
        set({ style });
        remember(style);
      } catch {
        /* The chat still shows, as it was last seen. */
      }
    },
    change: (changes) => {
      changed += 1;
      unsaved += 1;
      const style = { ...get().style, ...changes };
      set({ style, status: "saving" });
      remember(style);
      const saved = queue.then(async () => {
        try {
          await api.saveStyle(changes);
          unsaved -= 1;
          if (!unsaved && get().status !== "failed") set({ status: "saved" });
        } catch {
          unsaved -= 1;
          set({ status: "failed" });
        }
      });
      queue = saved;
      return saved;
    },
  }));
}

export const useChatStyleStore = createChatStyleStore({ api: chatClient, storage: () => (typeof window === "undefined" ? undefined : window.localStorage) });
