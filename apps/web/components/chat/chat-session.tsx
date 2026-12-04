"use client";

import Link from "next/link";
import { useParams } from "next/navigation";

import { ChatConversation } from "@/components/chat/chat-conversation";
import { Button } from "@/components/ui/button";
import { useWorkspaceStore } from "@/stores/workspace-store";

export function ChatSession() {
  const { id } = useParams<{ id: string }>();
  const status = useWorkspaceStore((state) => state.viewer.status);
  const found = useWorkspaceStore((state) => state.sessions.some((session) => session.id === id));

  if (status === "loading") return <div className="mx-auto mt-14 w-full max-w-3xl space-y-6 px-4 py-8 sm:px-8" aria-busy="true">
    <div className="ml-auto h-12 w-2/5 animate-pulse rounded-xl bg-muted" />
    <div className="h-24 w-4/5 animate-pulse rounded-xl bg-muted" />
  </div>;
  if (found) return <ChatConversation key={id} sessionId={id} />;
  const signedIn = status === "user";
  return <div className="flex h-full flex-col items-center justify-center gap-3 px-4 text-center">
    <p className="text-sm text-muted-foreground">{signedIn ? "This session is not saved in this browser." : "Sign in to open your sessions."}</p>
    <Button nativeButton={false} render={<Link href={signedIn ? "/chat" : `/login?next=${encodeURIComponent(`/chat/${id}`)}`} />} variant="outline" size="sm">{signedIn ? "Start a new session" : "Sign in"}</Button>
  </div>;
}
