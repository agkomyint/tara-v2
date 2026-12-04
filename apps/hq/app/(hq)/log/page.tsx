import type { Metadata } from "next";

import { Log } from "@/components/log";

export const metadata: Metadata = { title: "Log" };

export default function Page() {
  return <Log />;
}
