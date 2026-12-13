import { TooltipProvider } from "@tara/ui/ui/tooltip";
import { StrictMode, useEffect } from "react";
import { createRoot } from "react-dom/client";

import { App } from "./app";
import { openLinksOutside } from "./native";

/** Follows the system's light or dark, as the website does before a person picks. */
function useSystemTheme() {
  useEffect(() => {
    const query = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      document.documentElement.classList.toggle("dark", query.matches);
      document.documentElement.classList.toggle("light", !query.matches);
    };
    apply();
    query.addEventListener("change", apply);
    return () => query.removeEventListener("change", apply);
  }, []);
}

function Root() {
  useSystemTheme();
  return <TooltipProvider><App /></TooltipProvider>;
}

openLinksOutside();
createRoot(document.getElementById("root")!).render(<StrictMode><Root /></StrictMode>);
