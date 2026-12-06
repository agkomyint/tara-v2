import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { CallScreen } from "@/components/meet/call-screen";
import { codeFrom } from "@/lib/gather/client";

export const metadata: Metadata = { title: "Call", robots: { index: false } };

export default async function Page({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const known = codeFrom(code);
  if (!known) notFound();
  return <CallScreen code={known} />;
}
