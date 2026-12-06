import type { Metadata } from "next";

import { ChatStyleSection } from "@/components/settings/chat-style-section";

export const metadata: Metadata = { title: "Chat thread", robots: { index: false } };

export default function Page() {
  return <ChatStyleSection />;
}
