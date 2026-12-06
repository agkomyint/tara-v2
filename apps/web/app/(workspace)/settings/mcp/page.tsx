import type { Metadata } from "next";

import { McpSection } from "@/components/settings/mcp-section";

export const metadata: Metadata = { title: "Tara MCP", robots: { index: false } };

export default function Page() {
  return <McpSection />;
}
