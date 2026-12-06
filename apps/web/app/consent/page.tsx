import type { Metadata } from "next";

import { ConsentForm } from "@/components/account/consent-form";
import { AuthShell } from "@/components/auth-shell";

export const metadata: Metadata = { title: "Allow access", robots: { index: false } };

export default function Page() {
  return (
    <AuthShell title="Allow access to Tara">
      <ConsentForm />
    </AuthShell>
  );
}
