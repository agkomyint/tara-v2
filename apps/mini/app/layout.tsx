import type { Metadata } from "next";

import "./globals.css";

export const metadata: Metadata = {
  title: "Mini",
  description: "Small standalone Next.js app in the tara-v2 repo. Runs on its own, core stays untouched.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
