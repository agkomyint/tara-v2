/** `tara models` and `tara search`. The other kinds are called from code, with `@tara/sdk` or the API. */
import { parseArgs, safeJson } from "./actions.ts";
import { signedApi, type Context } from "./context.ts";
import { clean } from "./format.ts";

async function signedModels(context: Context) {
  const api = await signedApi(context);
  return context.models(() => api.coreToken());
}

export async function models(argv: string[], context: Context) {
  const options = parseArgs(argv);
  const list = await (await signedModels(context)).list();
  if (options.json) return context.out(safeJson({ models: list }));
  if (list.length === 0) return context.out("No model is available right now.");
  for (const { id, kind, pricing } of list) {
    const price = pricing.per === "request" ? `$${pricing.usd} per ${pricing.unit}` : `$${pricing.input_usd} in, $${pricing.output_usd} out, per million ${pricing.unit}`;
    context.out(clean(`${kind.padEnd(11)}${id}  ${price}`));
  }
}

export async function search(argv: string[], context: Context) {
  const options = parseArgs(argv);
  const query = options.words.join(" ").trim();
  if (!query || options.flags.length) throw new Error('Say what to look for, for example: tara search "rust"');
  const answer = await (await signedModels(context)).search(query);
  if (options.json) return context.out(safeJson(answer));
  if (answer.results.length === 0) return context.out("Nothing found.");
  for (const { title, url } of answer.results) {
    context.out(clean(title ?? ""));
    context.out(`  ${clean(url ?? "")}`);
  }
}
