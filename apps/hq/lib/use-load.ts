"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";

import { hq, HqError } from "@/lib/api";

/** One GET from HQ, with a way to ask again. An ended session goes back to sign-in. */
export function useLoad<T>(path: string) {
  const [state, setState] = useState<{ path: string; data?: T; error?: string }>({ path });
  const router = useRouter();
  const [turn, setTurn] = useState(0);
  const reload = useCallback(() => setTurn((value) => value + 1), []);

  useEffect(() => {
    let current = true;
    hq<T>(path).then(
      (data) => current && setState({ path, data }),
      (error: unknown) => {
        if (!current) return;
        if (error instanceof HqError && error.status === 401) router.replace("/sign-in");
        else setState({ path, error: error instanceof Error ? error.message : "HQ could not be reached." });
      },
    );
    return () => {
      current = false;
    };
  }, [path, turn, router]);

  // An answer for another path is not shown while the new one loads.
  const same = state.path === path;
  return { data: same ? state.data : undefined, error: same ? state.error : undefined, reload };
}
