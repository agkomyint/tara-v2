"use client";

/** Models as an Orbit app: playground only. What Tara serves (prices, thinking levels, Try, API example)
 * and what you spent. Keys are managed in Settings → Developer, never here. */
import { ModelsSection } from "@/components/settings/models-section";
import { UsageSection } from "@/components/settings/usage-section";
import { ScrollArea } from "@/components/ui/scroll-area";

export function ModelsApp() {
  return <ScrollArea className="min-h-0 flex-1">
    <div className="space-y-8 p-4">
      <ModelsSection />
      <UsageSection />
    </div>
  </ScrollArea>;
}
