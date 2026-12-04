import type { Metadata } from "next";

import { UsageSection } from "@/components/settings/usage-section";

export const metadata: Metadata = { title: "Usage", robots: { index: false } };

export default function Page() {
  return <UsageSection />;
}
