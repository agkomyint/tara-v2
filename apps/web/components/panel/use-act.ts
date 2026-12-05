"use client";

import { useState } from "react";

import { errorText } from "@/lib/api";

/** One button's work at a time, with what went wrong. */
export function useAct(after: () => void) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const act = async (work: () => Promise<unknown>) => {
    setBusy(true);
    setProblem(null);
    try {
      await work();
      after();
    } catch (failure) {
      setProblem(errorText(failure));
    } finally {
      setBusy(false);
    }
  };
  return { busy, problem, act };
}
