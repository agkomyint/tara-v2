import type { Metadata } from "next";
import { Suspense } from "react";

import { DeviceScreen } from "@/components/account/device-screen";
import { AuthShell } from "@/components/auth-shell";

export const metadata: Metadata = { title: "Connect an app", robots: { index: false } };

export default async function Page({ searchParams }: { searchParams: Promise<{ user_code?: string }> }) {
  const { user_code: code } = await searchParams;
  return (
    <AuthShell title="Connect an app">
      <Suspense>
        <DeviceScreen code={typeof code === "string" ? code : ""} />
      </Suspense>
    </AuthShell>
  );
}
