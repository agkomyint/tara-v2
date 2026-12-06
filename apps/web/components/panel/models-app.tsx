"use client";

/** Models as an Orbit app: what Tara serves (prices, thinking levels, the API example), what you spent, and the keys
 * that call it. Raw: it reuses the Settings sections until it gets its own screen. */
import { ApiKeysSection } from "@/components/settings/api-keys-section";
import { ModelsSection } from "@/components/settings/models-section";
import { UsageSection } from "@/components/settings/usage-section";
import { GatewaySection } from "@/components/settings/gateway-section";
import { ScrollArea } from "@/components/ui/scroll-area";

export function ModelsApp() {
  return <ScrollArea className="min-h-0 flex-1">
    <div className="space-y-8 p-4">
      <GatewaySection />
      <ModelsSection />
      <UsageSection />
      <ApiKeysSection />
    </div>
  </ScrollArea>;
}
