"use client";

import { useEffect, useState } from "react";

import { listModels, type Model } from "@/lib/chat/transport";
import { useWorkspaceStore } from "@/stores/workspace-store";

/** The models the gateway can serve right now. The choice stays in this browser. */
export function ModelPicker() {
  const signedIn = useWorkspaceStore((state) => state.viewer.status === "user");
  const model = useWorkspaceStore((state) => state.model);
  const setModel = useWorkspaceStore((state) => state.setModel);
  const [models, setModels] = useState<Model[]>([]);

  useEffect(() => {
    if (!signedIn) return;
    const controller = new AbortController();
    listModels(undefined, controller.signal).then(
      (list) => {
        setModels(list);
        // A saved choice that is no longer served gives way to the first model.
        const saved = useWorkspaceStore.getState().model;
        if (list[0] && !list.some((other) => other.id === saved)) setModel(list[0].id);
      },
      () => {},
    );
    return () => controller.abort();
  }, [signedIn, setModel]);

  if (!signedIn || !models.length) return null;
  return <select
    aria-label="Model"
    value={model ?? models[0].id}
    onChange={(event) => setModel(event.target.value)}
    className="h-8 max-w-[60%] rounded-full border border-border/70 bg-card px-3 text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:border-accent/60"
  >
    {models.map((option) => <option key={option.id} value={option.id}>{option.id} · {option.owned_by}</option>)}
  </select>;
}
