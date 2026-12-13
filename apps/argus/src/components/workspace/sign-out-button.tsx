import { ArrowLeft } from "lucide-react";

// ARGUS lives inside Taraspace: signing in and out happens there, so this leads back to Tara.
export function SignOutButton() {
  return (
    // Outside ARGUS (its base path is /argus), so a plain link, not next/link.
    // eslint-disable-next-line @next/next/no-html-link-for-pages
    <a href="/" target="_top" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
      <ArrowLeft className="size-4" />
      Taraspace
    </a>
  );
}
