"use client";

import { useSyncExternalStore } from "react";

import { ChatConversation } from "@/components/chat/chat-conversation";
import { useWorkspaceStore } from "@/stores/workspace-store";

const subscribe = () => () => {};

/** The `/chat` screen. "New session" remounts it by key. `?prompt=` (from sign-in) fills the composer. */
export function NewChat() {
  const nonce = useWorkspaceStore((state) => state.newChatNonce);
  // Read once the browser has the real address; the key keeps a sent first message from remounting the screen.
  const search = useSyncExternalStore(subscribe, () => window.location.search, () => "");
  const prompt = new URLSearchParams(search).get("prompt")?.trim() ?? "";
  return <ChatConversation key={nonce} initialPrompt={prompt} />;
}
