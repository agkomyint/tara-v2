import type { ReactNode } from "react";

/** The frame of the pages seen before signing in. */
export function Door({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="grid min-h-dvh place-items-center px-5">
      <div className="grid w-full max-w-sm gap-4 rounded-xl border bg-card p-6">
        <span aria-hidden className="size-8 bg-foreground [mask:url(/tara-mark.svg)_center/contain_no-repeat]" />
        <h1 className="text-lg font-semibold">{title}</h1>
        {children}
      </div>
    </main>
  );
}
