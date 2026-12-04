import type { Metadata } from "next";

import { GoogleButton } from "@/components/account/google-button";
import { AuthShell } from "@/components/auth-shell";
import { safeNext } from "@/lib/safe-next";

export const metadata: Metadata = { title: "Sign in", robots: { index: false } };

export default async function Page({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next } = await searchParams;
  return (
    <AuthShell title="Sign in to Tara">
      <GoogleButton next={safeNext(next)} />
    </AuthShell>
  );
}
