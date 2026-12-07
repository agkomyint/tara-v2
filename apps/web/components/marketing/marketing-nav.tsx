import Link from "next/link";
import { TaraLogo } from "@/components/brand/tara-logo";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";

export function MarketingNav() {
  return <header className="border-b border-border bg-background">
    <div className="mx-auto flex h-16 max-w-[1200px] items-center justify-between gap-4 px-5 sm:px-8 lg:px-10">
      <Link href="/" aria-label="TaraSpace home" className="inline-flex h-10 items-center"><TaraLogo /></Link>
      <div className="flex items-center gap-2">
        <Link href="/our-mission" className="hidden items-center px-2 text-sm text-muted-foreground hover:text-foreground sm:inline-flex">Our mission</Link>
        <ThemeToggle />
        <Button nativeButton={false} render={<Link href="/chat" />} variant="accent">Open workspace</Button>
      </div>
    </div>
  </header>;
}
