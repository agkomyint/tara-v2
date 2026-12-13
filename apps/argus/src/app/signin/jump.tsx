"use client";

import { useEffect } from "react";

export function SignInJump({ to }: { to: string }) {
  useEffect(() => {
    (window.top ?? window).location.href = to;
  }, [to]);
  return (
    <main className="grid min-h-dvh place-items-center p-6 text-sm text-muted-foreground">
      <a href={to} target="_top" className="underline">
        Sign in to Taraspace to use ARGUS
      </a>
    </main>
  );
}
