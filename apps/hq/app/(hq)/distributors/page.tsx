import type { Metadata } from "next";

import { Distributors } from "@/components/distributors";

export const metadata: Metadata = { title: "Distributors" };

export default function Page() {
  return <Distributors />;
}
