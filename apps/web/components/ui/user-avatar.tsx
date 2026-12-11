"use client";

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { cn } from "@/lib/utils";

/** A person's picture, or the first letter of their name until they have one. */
export function UserAvatar({ name, image, className }: { name: string; image?: string | null; className?: string }) {
  return <Avatar className={cn("bg-accent/15", className)}>
    {image ? <AvatarImage src={image} alt="" /> : null}
    <AvatarFallback aria-hidden="true" className="bg-accent/15 font-semibold text-foreground">{(name || "?").trim().charAt(0).toLocaleUpperCase()}</AvatarFallback>
  </Avatar>;
}
