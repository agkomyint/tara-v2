import type { Metadata } from "next";

import { Staff } from "@/components/staff";

export const metadata: Metadata = { title: "Staff" };

export default function Page() {
  return <Staff />;
}
