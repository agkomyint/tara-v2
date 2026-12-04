import type { Metadata } from "next";

import { Enroll } from "@/components/enroll";

export const metadata: Metadata = { title: "Set up your passkey" };

export default function Page() {
  return <Enroll />;
}
