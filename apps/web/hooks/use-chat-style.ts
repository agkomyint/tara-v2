"use client";

import { useEffect } from "react";

import { useChatStyleStore } from "@/stores/chat-style-store";
import { useWorkspaceStore } from "@/stores/workspace-store";

/** The signed-in person's thread style, read again each time a screen that uses it opens. Guests see the default. */
export function useChatStyle() {
  const account = useWorkspaceStore((state) => (state.viewer.status === "user" ? state.viewer.user.id : null));
  const load = useChatStyleStore((state) => state.load);
  useEffect(() => {
    if (account) void load(account);
  }, [account, load]);
  return useChatStyleStore((state) => state.style);
}
