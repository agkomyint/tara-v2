import type { Metadata } from "next";

import { GatherApp } from "@/components/panel/gather-app";
import { WorkspacePage } from "@/components/workspace/workspace-page";

export const metadata: Metadata = { title: "Gather", robots: { index: false } };

/** The same screen as Gather in Orbit, for links from outside a chat and the way back from a call. */
export default function Page() {
  return <WorkspacePage title="Gather" fill>
    <div className="flex h-full min-h-0 flex-col"><GatherApp /></div>
  </WorkspacePage>;
}
