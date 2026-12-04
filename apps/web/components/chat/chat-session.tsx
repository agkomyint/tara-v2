"use client";

import Link from "next/link";
import { useParams } from "next/navigation";

import { ChatConversation, ConversationSkeleton } from "@/components/chat/chat-conversation";
import { Button } from "@/components/ui/button";
import { useWorkspaceStore } from "@/stores/workspace-store";

export function ChatSession() {
  const { id } = useParams<{ id: string }>();
  const status = useWorkspaceStore((state) => state.viewer.status);
  const missing = useWorkspaceStore((state) => state.missing[id]);

  if (status === "loading") return <ConversationSkeleton />;
  if (status === "user" && !missing) return <ChatConversation key={id} sessionId={id} />;
  const signedIn = status === "user";
  return <div className="flex h-full flex-col items-center justify-center gap-3 px-4 text-center">
    <p className="text-sm text-muted-foreground">{signedIn ? "This session is not in your account." : "Sign in to open your sessions."}</p>
    <Button nativeButton={false} render={<Link href={signedIn ? "/chat" : `/login?next=${encodeURIComponent(`/chat/${id}`)}`} />} variant="outline" size="sm">{signedIn ? "Start a new session" : "Sign in"}</Button>
  </div>;
}
