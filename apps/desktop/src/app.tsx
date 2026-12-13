import { TaraLogo } from "@tara/ui/brand/tara-logo";
import { Button } from "@tara/ui/ui/button";
import { useEffect } from "react";

import { ChatView } from "./chat-view";
import { SignIn } from "./sign-in";
import { Sidebar } from "./sidebar";
import { useStore } from "./store";

export function App() {
  const viewer = useStore((state) => state.viewer);
  useEffect(() => void useStore.getState().boot(), []);

  if (viewer.status === "loading") return <main className="flex h-full items-center justify-center"><TaraLogo showWordmark={false} markClassName="size-10 animate-pulse" /></main>;
  if (viewer.status === "error") return <main className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
    <p role="alert" className="text-sm text-destructive">Cannot reach Tara: {viewer.message}</p>
    <Button type="button" variant="outline" onClick={() => void useStore.getState().boot()}>Try again</Button>
  </main>;
  if (viewer.status === "guest") return <SignIn />;
  return <div className="flex h-full bg-background text-foreground">
    <Sidebar user={viewer.user} />
    <ChatView />
  </div>;
}
