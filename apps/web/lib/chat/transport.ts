import { authorization, browserFetch, failure, type Fetch } from "@/lib/core";

/** How the chat screen gets a reply: through the model gateway. Nothing else in the app talks to a model. */
export type ChatMessage = { id: string; role: "user" | "assistant"; text: string };

export type ChatTransport = {
  /** Yields the reply piece by piece. Throws with a message a person can read. */
  reply: (messages: readonly ChatMessage[], signal: AbortSignal, model?: string) => AsyncIterable<string>;
};

export type Model = { id: string; owned_by: string };

export async function listModels(fetcher: Fetch = browserFetch, signal?: AbortSignal): Promise<Model[]> {
  const response = await fetcher("/v1/models", { headers: await authorization(fetcher, signal), signal });
  if (!response.ok) throw await failure(response);
  return ((await response.json()) as { data: Model[] }).data;
}

export function gatewayTransport(fetcher: Fetch = browserFetch): ChatTransport {
  return {
    async *reply(messages, signal, model) {
      const chosen = model ?? (await listModels(fetcher, signal))[0]?.id;
      if (!chosen) throw new Error("No model is available right now.");
      const response = await fetcher("/v1/chat/completions", {
        method: "POST",
        headers: { ...(await authorization(fetcher, signal)), "content-type": "application/json" },
        body: JSON.stringify({ model: chosen, stream: true, messages: messages.map(({ role, text }) => ({ role, content: text })) }),
        signal,
      });
      if (!response.ok || !response.body) throw await failure(response);

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let pending = "";
      let answered = false;
      let done = false;
      try {
        while (!done) {
          const chunk = await reader.read();
          if (chunk.done) break;
          pending += decoder.decode(chunk.value, { stream: true });
          const lines = pending.split("\n");
          pending = lines.pop() ?? "";
          for (const line of lines) {
            const data = line.startsWith("data:") ? line.slice(5).trim() : "";
            if (data === "[DONE]") done = true;
            const piece = data.startsWith("{") ? deltaText(data) : "";
            if (!piece) continue;
            answered = true;
            yield piece;
          }
        }
      } finally {
        void reader.cancel().catch(() => {});
      }
      if (!done) throw new Error("The reply was cut off. Try again.");
      if (!answered) throw new Error("The model returned no text. Try again or pick another model.");
    },
  };
}

function deltaText(data: string): string {
  try {
    const content = (JSON.parse(data) as { choices?: { delta?: { content?: unknown } }[] }).choices?.[0]?.delta?.content;
    return typeof content === "string" ? content : "";
  } catch {
    return "";
  }
}
