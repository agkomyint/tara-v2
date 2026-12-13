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

/** Credit every member may claim once. `credit_ends_at` is when what is left of it is taken back; null keeps it. */
export type Promotion = {
  id: string;
  name: string;
  message: string;
  amount: number;
  ends_at: string;
  credit_ends_at: string | null;
  claimed_at: string | null;
  open: boolean;
};

export type TaraAccountOptions = {
  baseUrl: string;
  token: () => Promise<string>;
  fetch?: (input: string, init?: RequestInit) => Promise<Response>;
};

export function createTaraAccount({ baseUrl, token, fetch: send = (input, init) => fetch(input, init) }: TaraAccountOptions) {
  const base = baseUrl.replace(/\/+$/, "");
  async function get<T>(path: string, method = "GET"): Promise<T> {
    const response = await send(`${base}${path}`, { method, headers: { authorization: `Bearer ${await token()}` } });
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
    /** Open promotions, and claimed ones whose credit has not ended. Signed-in session only. */
    promotions: async () => (await get<{ promotions: Promotion[] }>("/v1/promotions")).promotions,
    /** Claims once; a second claim adds nothing (`claimed: false`). */
    claim: (id: string) => get<{ claimed: boolean; amount: number }>(`/v1/promotions/${encodeURIComponent(id)}/claim`, "POST"),
  };
}

export type TaraAccount = ReturnType<typeof createTaraAccount>;
