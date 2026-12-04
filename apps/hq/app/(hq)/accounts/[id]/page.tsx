import type { Metadata } from "next";

import { AccountPage } from "@/components/account";

export const metadata: Metadata = { title: "Account" };

export default async function Page({ params }: PageProps<"/accounts/[id]">) {
  const { id } = await params;
  return <AccountPage id={id} />;
}
