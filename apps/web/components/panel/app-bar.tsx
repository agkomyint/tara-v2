"use client";

import { Fragment, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Ellipsis, type LucideIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

export type AppAction = { label: string; icon: LucideIcon; onSelect: () => void; disabled?: boolean; separated?: boolean };

/**
 * The shown app's part of Orbit's top bar: its ⋯ menu, then what is used too often to hide.
 * `slot` is null while the app is not the one shown. The slot is a size container.
 */
export function AppBar({ slot, menu, children }: { slot: HTMLElement | null; menu: AppAction[]; children?: ReactNode }) {
  if (!slot) return null;
  return createPortal(<>
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button type="button" variant="ghost" size="icon-xs" aria-label="More actions" title="More actions" />}>
        <Ellipsis aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        {menu.map(({ label, icon: Icon, onSelect, disabled, separated }) => <Fragment key={label}>
          {separated ? <DropdownMenuSeparator /> : null}
          <DropdownMenuItem disabled={disabled} onClick={onSelect}><Icon aria-hidden="true" />{label}</DropdownMenuItem>
        </Fragment>)}
      </DropdownMenuContent>
    </DropdownMenu>
    <div className="ml-auto flex items-center gap-1">{children}</div>
  </>, slot);
}
