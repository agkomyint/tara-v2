"use client";

import { useEffect } from "react";

const DASHBOARD_SHELL_CLASS = "tara-dashboard-shell";

export function WorkspaceRootScrollLock() {
  useEffect(() => {
    document.documentElement.classList.add(DASHBOARD_SHELL_CLASS);
    document.body.classList.add(DASHBOARD_SHELL_CLASS);

    return () => {
      document.documentElement.classList.remove(DASHBOARD_SHELL_CLASS);
      document.body.classList.remove(DASHBOARD_SHELL_CLASS);
    };
  }, []);

  return null;
}
