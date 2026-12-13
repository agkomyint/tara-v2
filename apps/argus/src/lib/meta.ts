import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { taraToken } from "@/lib/tara";

// Muse models through Tara Gateway, signed as the member, so Tara bills their credit for every call.
// `TARA_CORE_URL` is the core (the gateway lives there); the key on each call is the member's ten-minute token.
export const GATEWAY = `${process.env.TARA_CORE_URL ?? "http://127.0.0.1:4870"}/v1`;

/** The member's token for Tara Gateway, or an error a person can act on. */
export async function gatewayKey(): Promise<string> {
  const token = await taraToken().catch(() => null);
  if (!token) throw new Error("Sign in to Taraspace to run ARGUS's models.");
  return token;
}

const meta = createOpenAICompatible({
  name: "tara",
  baseURL: GATEWAY,
  supportsStructuredOutputs: true,
  fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    headers.set("authorization", `Bearer ${await gatewayKey()}`);
    return fetch(input, { ...init, headers });
  }) as typeof fetch,
});

export const chatModel = () => meta(process.env.META_MODEL ?? "muse-spark-1.3");
