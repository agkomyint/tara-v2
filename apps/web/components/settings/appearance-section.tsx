"use client";

import { useSyncExternalStore } from "react";
import { useTheme } from "next-themes";

import { SectionHeading } from "@/components/settings/section-heading";

const subscribe = () => () => {};

export function AppearanceSection() {
  const { theme, setTheme } = useTheme();
  const mounted = useSyncExternalStore(subscribe, () => true, () => false);
  return <section aria-label="Appearance" className="space-y-6">
    <SectionHeading title="Appearance" description="Make Tara feel at home on your device." />
    <fieldset className="space-y-3">
      <legend className="text-[15px] font-medium">Color theme</legend>
      <p className="text-[13px] text-muted-foreground">Choose a theme, or follow your device settings.</p>
      <div className="grid grid-cols-3 gap-2">
        {(["light", "dark", "system"] as const).map((value) => <label key={value} className="relative flex min-h-16 cursor-pointer items-center justify-center rounded-lg border border-border px-2 has-checked:border-ring has-checked:bg-muted has-focus-visible:ring-2 has-focus-visible:ring-ring">
          <input type="radio" name="settings-theme" value={value} checked={mounted && theme === value} onChange={() => setTheme(value)} className="sr-only" />
          <span className="text-[15px] font-medium capitalize">{value}</span>
        </label>)}
      </div>
    </fieldset>
  </section>;
}
