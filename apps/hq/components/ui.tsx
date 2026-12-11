"use client";

import { Inbox, X } from "lucide-react";
import { useEffect, useRef, type ComponentProps, type ReactNode } from "react";

import { cn } from "@/lib/utils";

const buttons = {
  primary: "bg-primary text-primary-foreground hover:bg-primary/90",
  outline: "border border-input bg-background text-foreground hover:bg-secondary",
  ghost: "bg-transparent text-foreground hover:bg-secondary",
  destructive: "bg-destructive text-white hover:bg-destructive/90 dark:text-background",
};
const sizes = { default: "h-9 px-3.5", sm: "h-8 px-3", lg: "h-10 px-4", icon: "size-9" };

export function Button({ className, variant = "primary", size = "default", ...props }: ComponentProps<"button"> & { variant?: keyof typeof buttons; size?: keyof typeof sizes }) {
  return (
    <button
      type="button"
      className={cn("inline-flex shrink-0 items-center justify-center gap-2 rounded-md text-sm font-medium transition-colors disabled:opacity-50", buttons[variant], sizes[size], className)}
      {...props}
    />
  );
}

const control = "w-full rounded-md border border-input bg-transparent px-3 text-sm placeholder:text-muted-foreground";

export const Input = ({ className, ...props }: ComponentProps<"input">) => <input className={cn(control, "h-9", className)} {...props} />;

export const TextArea = ({ className, ...props }: ComponentProps<"textarea">) => <textarea className={cn(control, "min-h-24 py-2", className)} {...props} />;

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="grid gap-2 text-xs font-medium">
      {label}
      {children}
      {hint && <span className="font-normal text-muted-foreground">{hint}</span>}
    </label>
  );
}

export function Panel({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="overflow-hidden rounded-xl border bg-card">
      <div className="flex min-h-12 items-center justify-between gap-3 border-b px-4 py-2">
        <h2 className="text-[13px] font-medium">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

export function Stat({ label, value, note }: { label: string; value: ReactNode; note?: string }) {
  return (
    <div className="rounded-xl border bg-card p-6">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-4 text-3xl font-semibold">{value}</p>
      {note && <p className="mt-1 text-xs text-muted-foreground">{note}</p>}
    </div>
  );
}

export function Table({ head, empty, children, rows }: { head: string[]; empty: string; rows: number; children: ReactNode }) {
  if (!rows) return <Empty>{empty}</Empty>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-xs">
        <thead>
          <tr className="border-b">
            {head.map((name, index) => (
              <th key={index} className="h-10 px-4 font-medium whitespace-nowrap text-muted-foreground">
                {name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y [&_td]:px-4 [&_td]:py-4">{children}</tbody>
      </table>
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return (
    <div className="grid justify-items-center gap-2 px-4 py-12 text-center text-xs text-muted-foreground">
      <Inbox className="size-5" aria-hidden />
      {children}
    </div>
  );
}

const tones = { plain: "bg-secondary text-foreground", good: "bg-success/12 text-success", bad: "bg-destructive/12 text-destructive", warn: "bg-warning/12 text-warning" };

export function Badge({ tone = "plain", children }: { tone?: keyof typeof tones; children: ReactNode }) {
  return <span className={cn("inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium whitespace-nowrap", tones[tone])}>{children}</span>;
}

export function Notice({ tone = "bad", children }: { tone?: "bad" | "good"; children: ReactNode }) {
  return (
    <p role={tone === "bad" ? "alert" : "status"} className={cn("rounded-md px-3 py-2 text-xs", tones[tone])}>
      {children}
    </p>
  );
}

/** The browser's own dialog: it keeps focus inside and closes on Escape. */
export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (!ref.current?.open) ref.current?.showModal();
  }, []);
  return (
    <dialog ref={ref} onClose={onClose} aria-label={title} className="m-auto w-[min(28rem,calc(100vw-2rem))] rounded-xl border bg-card p-0 text-foreground backdrop:bg-black/50">
      <div className="flex items-center justify-between border-b px-4 py-2">
        <h2 className="text-[13px] font-medium">{title}</h2>
        <Button variant="ghost" size="icon" aria-label="Close" onClick={onClose}>
          <X className="size-4" />
        </Button>
      </div>
      <div className="grid gap-4 p-4">{children}</div>
    </dialog>
  );
}
