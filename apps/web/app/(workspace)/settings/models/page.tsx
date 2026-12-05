import type { Metadata } from "next";

import { ModelsSection } from "@/components/settings/models-section";

export const metadata: Metadata = { title: "Models", robots: { index: false } };

export default function Page() {
  return <ModelsSection />;
}
