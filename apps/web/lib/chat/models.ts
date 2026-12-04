import { authorization, browserFetch, failure, type Fetch } from "@/lib/core";

export type Model = { id: string; owned_by: string };

/** The models the gateway can serve right now. */
export async function listModels(fetcher: Fetch = browserFetch, signal?: AbortSignal): Promise<Model[]> {
  const response = await fetcher("/v1/models", { headers: await authorization(fetcher, signal), signal });
  if (!response.ok) throw await failure(response);
  return ((await response.json()) as { data: Model[] }).data;
}
