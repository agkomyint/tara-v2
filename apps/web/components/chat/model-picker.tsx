"use client";

import { Check, ChevronDown, Search } from "lucide-react";
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";

import { cacheModels, cachedModels, groupByMaker, listModels, type Model } from "@/lib/chat/models";
import { useWorkspaceStore } from "@/stores/workspace-store";
import { EFFORTS, effortFor } from "@/lib/chat/efforts";
import type { ChatEffort } from "@tara/sdk";
import { ScrollArea } from "@/components/ui/scroll-area";

/** Models matching the search, in maker-then-id order; flat keeps keyboard order. */
function filtered(models: readonly Model[], query: string) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const hits = models.filter((model) => words.every((word) => `${model.id} ${model.owned_by}`.toLowerCase().includes(word)));
  return groupByMaker(hits).flatMap((group) => group.models);
}

/**
 * Chooses which model the next message uses. Compact menu above the composer:
 * each row shows the model and its provider, so the pick is visible without
 * group headers or a footer. Hidden until the list loads, so a failed load
 * never blocks chatting.
 */
export function ModelPicker({ disabled, className }: { disabled?: boolean; className?: string }) {
  const signedIn = useWorkspaceStore((state) => state.viewer.status === "user");
  const model = useWorkspaceStore((state) => state.model);
  const setModel = useWorkspaceStore((state) => state.setModel);
  const savedEffort = useWorkspaceStore((state) => state.effort);
  const setEffort = useWorkspaceStore((state) => state.setEffort);
  const setLevels = useWorkspaceStore((state) => state.setLevels);
  // Paint from the last list this browser saw; the effect below refreshes it in the background.
  const [models, setModels] = useState<Model[]>(cachedModels);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const listId = useId();

  useEffect(() => {
    if (!signedIn) return;
    const cached = cachedModels();
    if (cached.length) setLevels(cached);
    const controller = new AbortController();
    listModels(undefined, controller.signal).then(
      (list) => {
        cacheModels(list);
        setModels(list);
        setLevels(list);
        // A saved choice that is no longer served gives way to the first model.
        const saved = useWorkspaceStore.getState().model;
        if (list[0] && !list.some((other) => other.id === saved)) setModel(list[0].id);
      },
      () => {},
    );
    return () => controller.abort();
  }, [signedIn, setModel, setLevels]);

  // A click or tap anywhere else closes the menu.
  useEffect(() => {
    if (!open) return;
    const away = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);

  if (!signedIn || models.length === 0 || !model) return null;
  const current = models.find((other) => other.id === model);
  const flat = filtered(models, query);
  const searchable = models.length > 6;

  const show = () => {
    setQuery("");
    setActive(Math.max(0, flat.findIndex((other) => other.id === model)));
    setOpen(true);
  };
  const close = () => { setOpen(false); button.current?.focus(); };
  const choose = (id: string) => {
    const levels = models.find((option) => option.id === id)?.efforts;
    // The saved effort carries over only where the new model takes it; otherwise Auto.
    setEffort(effortFor(savedEffort, levels));
    setModel(id);
    close();
  };
  const chooseEffort = (id: string, effort: ChatEffort | undefined) => { setModel(id); setEffort(effort); close(); };
  const keys = (event: KeyboardEvent) => {
    if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close(); return; }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (flat.length) setActive((at) => (at + (event.key === "ArrowDown" ? 1 : -1) + flat.length) % flat.length);
      return;
    }
    if (event.key === "Enter" && flat[active]) { event.preventDefault(); choose(flat[active].id); }
  };

  return <div ref={root} className={`relative min-w-0 ${className ?? ""}`} onKeyDown={open ? keys : undefined}>
    <button
      ref={button}
      type="button"
      disabled={disabled}
      aria-haspopup="listbox"
      aria-expanded={open}
      aria-label={current ? `Model: ${current.id} by ${current.owned_by}` : `Model: ${model}`}
      onClick={() => (open ? close() : show())}
      onKeyDown={(event) => { if (!open && (event.key === "ArrowDown" || event.key === "ArrowUp")) { event.preventDefault(); show(); } }}
      className="inline-flex h-8 max-w-[46vw] items-center gap-1 rounded-full border border-border/70 bg-card px-2.5 text-xs text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-50 aria-expanded:border-accent/60 aria-expanded:text-foreground sm:max-w-[220px]"
    >
      <span className="truncate font-medium text-foreground/90">{model}</span>
      {current?.owned_by ? <span className="hidden shrink-0 truncate text-[11px] text-muted-foreground @lg:inline">· {current.owned_by}</span> : null}
      <ChevronDown className={`size-3.5 shrink-0 transition-transform ${open ? "rotate-180" : ""}`} aria-hidden="true" />
    </button>
    {open ? <div className="absolute right-0 bottom-full z-50 mb-1.5 flex max-h-[min(18rem,50dvh)] w-[min(15rem,calc(100vw-3rem))] flex-col overflow-hidden rounded-xl border border-border bg-popover text-popover-foreground shadow-lg animate-in fade-in slide-in-from-bottom-1 duration-150">
      {searchable ? <label className="flex shrink-0 items-center gap-2 border-b border-border px-3">
        <Search className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
        <span className="sr-only">Search models</span>
        <input
          ref={(node) => { if (node && window.matchMedia("(pointer: fine)").matches) node.focus(); }}
          value={query}
          onChange={(event) => { setQuery(event.target.value); setActive(0); }}
          placeholder="Search models"
          role="combobox"
          aria-expanded="true"
          aria-controls={listId}
          aria-activedescendant={flat[active] ? `${listId}-${flat[active].id}` : undefined}
          className="h-9 min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground sm:text-sm"
        />
      </label> : null}
      <ScrollArea className="flex-1" viewportProps={{ id: listId, role: "listbox", "aria-label": "Models", tabIndex: searchable ? -1 : 0, className: "p-1" }} viewportRef={(node) => { if (node && !searchable) node.focus(); }}>
        {flat.length === 0 ? <p className="px-3 py-5 text-center text-sm text-muted-foreground">No model matches.</p> : null}
        {flat.map((option, index) => {
          const selected = option.id === model;
          const effective = option.id === model ? effortFor(savedEffort, option.efforts) : undefined;
          const levels = EFFORTS.filter((choice) => choice.value === undefined || option.efforts?.includes(choice.value as ChatEffort));
          return <div
            key={option.id}
            id={`${listId}-${option.id}`}
            role="option"
            aria-selected={selected}
            ref={(node) => { if (node && index === active) node.scrollIntoView({ block: "nearest" }); }}
            onPointerMove={() => { if (index !== active) setActive(index); }}
            onClick={() => choose(option.id)}
            className={`min-h-9 cursor-pointer rounded-lg px-2 py-1.5 text-[13px] leading-tight ${index === active ? "bg-muted text-foreground" : ""}`}
          >
            <span className="flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate font-medium">{option.id}</span>
              <span className="max-w-[42%] shrink-0 truncate text-[11px] text-muted-foreground">{option.owned_by}</span>
              {selected ? <Check className="size-3.5 shrink-0 text-accent" aria-hidden="true" /> : null}
            </span>
            {option.efforts?.length ? <span className="mt-1.5 flex flex-wrap gap-1.5" onClick={(event) => event.stopPropagation()}>
              {levels.map((choice) => {
                const on = effective === choice.value;
                return <button
                  key={choice.label}
                  type="button"
                  title={choice.hint}
                  aria-pressed={on}
                  onClick={(event) => { event.stopPropagation(); chooseEffort(option.id, choice.value); }}
                  className={`inline-flex min-h-10 items-center rounded-full border px-3 py-1.5 text-xs leading-tight outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring sm:min-h-6 sm:px-2 sm:py-0.5 sm:text-[11px] ${on ? "border-accent/60 bg-accent/15 font-medium text-foreground" : "border-border/70 text-muted-foreground hover:text-foreground"}`}
                >{choice.label}</button>;
              })}
            </span> : null}
          </div>;
        })}
      </ScrollArea>
    </div> : null}
  </div>;
}
