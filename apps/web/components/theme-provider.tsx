"use client";

import { ThemeProvider as NextThemesProvider } from "next-themes";

const NEXT_THEMES_SCRIPT_WARNING = "Encountered a script tag while rendering React component.";
const taraGlobal = globalThis as typeof globalThis & { __taraNextThemesWarningFiltered?: boolean };

if (process.env.NODE_ENV === "development" && !taraGlobal.__taraNextThemesWarningFiltered) {
  taraGlobal.__taraNextThemesWarningFiltered = true;
  const originalConsoleError = console.error;
  console.error = (...args: unknown[]) => {
    if (typeof args[0] === "string" && args[0].includes(NEXT_THEMES_SCRIPT_WARNING)) return;
    originalConsoleError(...args);
  };
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  return (
    <NextThemesProvider
      attribute="class"
      defaultTheme="system"
      disableTransitionOnChange
      enableSystem
    >
      {children}
    </NextThemesProvider>
  );
}
