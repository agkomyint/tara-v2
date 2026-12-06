import type { Metadata } from "next";

import { Gather } from "@/components/gather";

export const metadata: Metadata = { title: "Gather" };

export default function Page() {
  return <Gather />;
}
