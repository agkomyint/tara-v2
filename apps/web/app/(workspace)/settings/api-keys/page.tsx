import type { Metadata } from "next";

import { ApiKeysSection } from "@/components/settings/api-keys-section";

export const metadata: Metadata = { title: "API keys", robots: { index: false } };

export default function Page() {
  return <ApiKeysSection />;
}
