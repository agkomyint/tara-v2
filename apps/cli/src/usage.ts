/** `tara usage`, and `/usage` in the chat screen: credit left and what was used. */
import type { Balance, Usage } from "@tara/sdk";

import { parseArgs, safeJson } from "./actions.ts";
import { signedApi, type Context } from "./context.ts";
import { clean } from "./format.ts";

/** Whole units to dollars: 1,000 is $1. Small amounts keep their digits. */
export const dollars = (units: number) => `$${(units / 1000).toFixed(Math.abs(units) < 10 ? 4 : 2)}`;
const count = (n: number) => n.toLocaleString("en-US");
const hours = (seconds: number) => (seconds >= 86400 ? `${Math.floor(seconds / 86400)} d` : seconds >= 3600 ? `${Math.floor(seconds / 3600)} h` : `${Math.max(1, Math.ceil(seconds / 60))} min`);

/** Rows of plain text. The same rows are printed by the command and shown in the chat screen. */
export function usageRows(balance: Balance, usage: Usage): string[] {
  const rows = [`Credit`, `  Available     ${dollars(balance.paid)}`];
  if (balance.free_limit > 0 || balance.free > 0) {
    rows.push(`  Free          ${dollars(balance.free)} of ${dollars(balance.free_limit)}${balance.free_resets_in ? `  (resets in ${hours(balance.free_resets_in)})` : ""}`);
  }
  rows.push("", `Last ${usage.days} day${usage.days === 1 ? "" : "s"}`);
  rows.push(`  Spent         ${dollars(usage.credit.spent)}${usage.credit.added ? `   added ${dollars(usage.credit.added)}` : ""}`);
  const { ai } = usage;
  rows.push(`  Model calls   ${count(ai.requests)}${ai.failed ? `   (${count(ai.failed)} failed)` : ""}   ${dollars(ai.cost)}`);
  rows.push(`  Tokens        ${count(ai.input_tokens)} in · ${count(ai.output_tokens)} out${ai.reasoning_tokens ? ` · ${count(ai.reasoning_tokens)} reasoning` : ""}`);
  if (usage.models.length) {
    rows.push("", "By model");
    const name = Math.min(32, Math.max(...usage.models.map((item) => item.model.length)));
    for (const item of usage.models) {
      rows.push(`  ${clean(item.model).slice(0, name).padEnd(name)}  ${String(count(item.requests)).padStart(6)} calls  ${dollars(item.cost).padStart(9)}`);
    }
  }
  if (usage.daily.length) {
    rows.push("", "By day");
    const top = Math.max(1, ...usage.daily.map((item) => item.cost));
    for (const item of usage.daily) {
      rows.push(`  ${item.day}  ${"█".repeat(Math.round((item.cost / top) * 20)).padEnd(20)}  ${dollars(item.cost).padStart(9)}  ${count(item.requests)} calls`);
    }
  }
  return rows;
}

export async function usage(argv: string[], context: Context) {
  const options = parseArgs(argv);
  const days = Number(options.flags.find(([name]) => name === "days")?.[1] ?? options.words[0] ?? 7);
  if (options.flags.some(([name]) => name !== "days") || options.yes || options.key !== undefined || options.input !== undefined || !Number.isInteger(days) || days < 1 || days > 90) {
    throw new Error("tara usage takes a number of days from 1 to 90 (or --days n) and --json.");
  }
  const api = await signedApi(context);
  const account = context.account(() => api.coreToken());
  const [balance, used] = await Promise.all([account.wallet(), account.usage(days)]);
  if (options.json) return context.out(safeJson({ balance, usage: used }));
  for (const row of usageRows(balance, used)) context.out(row);
}
