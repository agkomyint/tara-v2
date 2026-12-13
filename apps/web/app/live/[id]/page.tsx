import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { LiveScreen } from "@/components/live/live-screen";

export const metadata: Metadata = { title: "Live", robots: { index: false } };

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!ID.test(id)) notFound();
  return <LiveScreen id={id.toLowerCase()} />;
}
