import type { Metadata } from "next";

import { Passkeys } from "@/components/passkeys";

export const metadata: Metadata = { title: "Your passkeys" };

export default function Page() {
  return <Passkeys />;
}
