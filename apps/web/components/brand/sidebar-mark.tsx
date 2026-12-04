import { PanelLeft } from "lucide-react";

import { TaraLogo } from "@/components/brand/tara-logo";

/**
 * The Tara mark on the button that opens or closes the sidebar. It turns into the sidebar icon on hover or focus,
 * so people see it is a button; on touch screens, where nothing hovers, the icon sits beside the mark.
 * The button needs the `group/mark` class.
 */
export function SidebarMark() {
  return <span className="relative inline-flex items-center gap-1.5">
    <span className="relative inline-flex size-6 items-center justify-center">
      <TaraLogo showWordmark={false} markClassName="size-6 transition-opacity duration-150 pointer-fine:group-hover/mark:opacity-0 pointer-fine:group-focus-visible/mark:opacity-0" />
      <PanelLeft aria-hidden="true" className="absolute size-[18px] text-foreground opacity-0 transition-opacity duration-150 pointer-coarse:hidden pointer-fine:group-hover/mark:opacity-100 pointer-fine:group-focus-visible/mark:opacity-100" />
    </span>
    <PanelLeft aria-hidden="true" className="hidden size-4 text-muted-foreground pointer-coarse:block" />
  </span>;
}
