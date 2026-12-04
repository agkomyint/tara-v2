import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { NotMoved } from "@/components/workspace/not-moved";
import { notMovedPages } from "@/lib/workspace-nav";

/** Only the listed addresses exist here; every other unknown address is a 404. */
export const dynamicParams = false;

export function generateStaticParams() {
  return notMovedPages.map(({ href }) => ({ section: href.slice(1).split("/") }));
}

type Props = { params: Promise<{ section: string[] }> };

async function find({ params }: Props) {
  const href = `/${(await params).section.join("/")}`;
  return notMovedPages.find((page) => page.href === href) ?? notFound();
}

export async function generateMetadata(props: Props): Promise<Metadata> {
  return { title: (await find(props)).label, robots: { index: false } };
}

export default async function Page(props: Props) {
  const page = await find(props);
  return <NotMoved title={page.label} path={page.href} />;
}
