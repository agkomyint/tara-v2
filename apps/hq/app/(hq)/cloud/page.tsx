import type { Metadata } from "next";

import { Cloud } from "@/components/cloud";

export const metadata: Metadata = { title: "Cloud" };

export default function Page() {
  return <Cloud />;
}
