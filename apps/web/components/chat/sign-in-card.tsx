import { Bot, History, Hourglass, Layers } from "lucide-react";

import { GoogleButton } from "@/components/account/google-button";

const perks = [
  { icon: History, label: "Keep your chat history" },
  { icon: Hourglass, label: "Tara keeps working after you leave" },
  { icon: Bot, label: "Subagents that work side by side" },
  { icon: Layers, label: "Choose your model" },
];

/** What a signed-out person sees under the message they tried to send. */
export function SignInCard({ next }: { next: string }) {
  return <section className="grid gap-6 rounded-3xl border border-border bg-card p-6 sm:grid-cols-2 sm:p-8">
    <div className="flex flex-col items-start">
      <h2 className="text-base font-semibold text-foreground">Continue your conversation</h2>
      <p className="mt-1 mb-6 text-sm text-muted-foreground">Sign in and Tara will answer.</p>
      <div className="mt-auto"><GoogleButton compact next={next} /></div>
    </div>
    <ul className="flex flex-col justify-center gap-4">
      {perks.map(({ icon: Icon, label }) => <li key={label} className="flex items-center gap-3 text-sm text-foreground">
        <Icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />{label}
      </li>)}
    </ul>
  </section>;
}
