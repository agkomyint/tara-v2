/** A signed-in person's own credit and use, on the core. Amounts are whole units: 1,000 is $1. */
import { TaraError } from "./index";

export type Balance = { paid: number; free: number; free_limit: number; free_resets_in: number | null };
export type Usage = {
  days: number;
  ai: { requests: number; failed: number; input_tokens: number; output_tokens: number; reasoning_tokens: number; cost: number };
  daily: { day: string; requests: number; cost: number }[];
  models: { model: string; requests: number; input_tokens: number; output_tokens: number; cost: number }[];
  /** Credit that came in and went out over the same days. */
  credit: { added: number; spent: number };
};

export type TaraAccountOptions = {
  baseUrl: string;
  token: () => Promise<string>;
  fetch?: (input: string, init?: RequestInit) => Promise<Response>;
};

export function createTaraAccount({ baseUrl, token, fetch: send = (input, init) => fetch(input, init) }: TaraAccountOptions) {
  const base = baseUrl.replace(/\/+$/, "");
  async function get<T>(path: string): Promise<T> {
    const response = await send(`${base}${path}`, { headers: { authorization: `Bearer ${await token()}` } });
    if (!response.ok) {
      const failure = (await response.json().catch(() => null)) as { error?: string | { message?: string } } | null;
      const message = typeof failure?.error === "string" ? failure.error : failure?.error?.message;
      throw new TaraError(response.status, message ?? `Request failed (${response.status})`);
    }
    return (await response.json()) as T;
  }
  return {
    wallet: () => get<Balance>("/v1/wallet"),
    /** `days` is 1 to 90; the server keeps it in range. */
    usage: (days = 7) => get<Usage>(`/v1/usage?days=${encodeURIComponent(String(days))}`),
  };
}

export type TaraAccount = ReturnType<typeof createTaraAccount>;
