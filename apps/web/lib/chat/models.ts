import { authorization, browserFetch, failure, type Fetch } from "@/lib/core";

export type Model = { id: string; owned_by: string; kind?: string };

/** The models a chat can name right now. */
export async function listModels(fetcher: Fetch = browserFetch, signal?: AbortSignal): Promise<Model[]> {
  const response = await fetcher("/v1/models", { headers: await authorization(fetcher, signal), signal });
  if (!response.ok) throw await failure(response);
  return ((await response.json()) as { data: Model[] }).data.filter((model) => !model.kind || model.kind === "chat");
}

/** Models grouped by maker for the picker, makers and models in alphabetical order. Models with no maker go under "Other". */
export function groupByMaker(models: readonly Model[]): { maker: string; models: Model[] }[] {
  const groups = new Map<string, Model[]>();
  for (const model of models) groups.set(model.owned_by || "Other", [...(groups.get(model.owned_by || "Other") ?? []), model]);
  return [...groups.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([maker, list]) => ({ maker, models: [...list].sort((a, b) => a.id.localeCompare(b.id)) }));
}
