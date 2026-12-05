"use client";

import { RealtimeClient } from "@supabase/realtime-js";
import { useEffect, useState } from "react";

import { authorization } from "@/lib/core";

type Watch = { url: string; key: string; topic: string; token: string; expiresAt: number };

/** The core's pass to the person's own channel, or null while live updates are off. */
async function watch(): Promise<Watch | null> {
  const response = await fetch("/v1/live", { headers: await authorization() });
  if (!response.ok) throw new Error("Live updates are not available");
  return ((await response.json()) as { live: Watch | null }).live;
}

const RENEW_WITHIN = 120;

/**
 * Goes up when the server says something of this person's changed, and when the tab is looked at again. A ping
 * only says that: read what changed through the core. Without live updates, looking again still works.
 */
export function usePings() {
  const [pings, setPings] = useState(0);

  useEffect(() => {
    let client: RealtimeClient | undefined;
    let timer: ReturnType<typeof setInterval> | undefined;
    let stopped = false;
    const ping = () => setPings((count) => count + 1);
    const looked = () => { if (document.visibilityState === "visible") ping(); };
    document.addEventListener("visibilitychange", looked);

    const listen = async () => {
      let current = await watch();
      if (!current || stopped) return;
      client = new RealtimeClient(`${current.url.replace(/^http/, "ws")}/realtime/v1`, {
        params: { apikey: current.key },
        accessToken: async () => current?.token ?? null,
      });
      // Set before joining: otherwise Realtime sees nobody, and the private channel refuses.
      await client.setAuth(current.token);
      if (stopped) return;
      client.channel(current.topic, { config: { private: true } }).on("broadcast", { event: "ping" }, ping).subscribe();
      timer = setInterval(() => {
        if (!current || current.expiresAt - Date.now() / 1000 > RENEW_WITHIN) return;
        watch().then((next) => {
          if (!next || stopped) return;
          current = next;
          return client?.setAuth(next.token);
        }).catch(() => {});
      }, 60_000);
    };
    listen().catch(() => {});

    return () => {
      stopped = true;
      document.removeEventListener("visibilitychange", looked);
      clearInterval(timer);
      void client?.disconnect();
    };
  }, []);

  return pings;
}
