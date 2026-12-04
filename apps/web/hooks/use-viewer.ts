"use client";

import { TaraError } from "@tara/sdk";
import { useEffect } from "react";

import { api, errorText } from "@/lib/api";
import { useWorkspaceStore, type Viewer } from "@/stores/workspace-store";

let asked = false;

/** Who is looking. Asks the API once per page load; the API checks again on every call. */
export function useViewer(): Viewer {
  const viewer = useWorkspaceStore((state) => state.viewer);
  const setViewer = useWorkspaceStore((state) => state.setViewer);
  useEffect(() => {
    if (asked) return;
    asked = true;
    api.me().then(
      (user) => setViewer({ status: "user", user }),
      (problem) => setViewer(problem instanceof TaraError && problem.status === 401 ? { status: "guest" } : { status: "error", message: errorText(problem) }),
    );
  }, [setViewer]);
  return viewer;
}
