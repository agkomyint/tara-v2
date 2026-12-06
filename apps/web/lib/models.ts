import { createTaraModels, type ModelCard, type ModelKind } from "@tara/sdk";

import { authorization } from "@/lib/core";

/** The website calls its own address; `next.config.ts` passes it on to the core. */
export const modelsClient = createTaraModels({
  baseUrl: "",
  token: () => authorization().then(({ authorization }) => authorization.slice("Bearer ".length)),
});

export const KINDS: { kind: ModelKind; title: string; path: string }[] = [
  { kind: "chat", title: "Chat", path: "chat/completions" },
  { kind: "embedding", title: "Embeddings", path: "embeddings" },
  { kind: "rerank", title: "Rerank", path: "rerank" },
  { kind: "image", title: "Images", path: "images" },
  { kind: "speech", title: "Speech", path: "audio/speech" },
  { kind: "search", title: "Web search", path: "search" },
];

export const priceLine = ({ pricing }: ModelCard) =>
  pricing.per === "request"
    ? `$${pricing.usd} per ${pricing.unit}`
    : pricing.unit === "tokens" && Number(pricing.output_usd) > 0
      ? `$${pricing.input_usd} in · $${pricing.output_usd} out, per million tokens`
      : `$${pricing.input_usd} per million ${pricing.unit}`;

export type ImageField = { name: string; label: string; type: "file" | "text" | "number"; optional?: boolean };

const picture: ImageField = { name: "image", label: "Picture", type: "file" };
const prompt: ImageField = { name: "prompt", label: "What you want", type: "text" };

/** What each image tool works from. None of them draws from words alone: they all change a picture. */
export function imageFields(id: string): ImageField[] {
  if (id.endsWith("remove-background") || id.endsWith("fast-upscale")) return [picture];
  if (id.endsWith("erase-object")) return [picture, { name: "mask", label: "Mask (white is erased)", type: "file" }];
  if (id.endsWith("inpaint")) return [picture, { name: "mask", label: "Mask (white is repainted)", type: "file", optional: true }, prompt];
  if (id.endsWith("outpaint")) return [picture, ...["left", "right", "up", "down"].map((name): ImageField => ({ name, label: `Pixels to add ${name}`, type: "number", optional: true }))];
  if (id.endsWith("search-replace")) return [picture, { name: "search_prompt", label: "What to replace", type: "text" }, prompt];
  if (id.endsWith("search-recolor")) return [picture, { name: "select_prompt", label: "What to recolour", type: "text" }, prompt];
  if (id.endsWith("style-transfer")) return [{ name: "init_image", label: "Picture", type: "file" }, { name: "style_image", label: "Style to copy", type: "file" }];
  return [picture, prompt];
}

/** A command that calls this model, with the person's own key in `$TARA_API_KEY`. */
export function example(model: ModelCard, base: string) {
  const auth = `-H "Authorization: Bearer $TARA_API_KEY"`;
  if (model.kind === "search") {
    const provider = model.id.replace(/-search$/, "");
    return `curl "${base}/search?q=rust&provider=${provider}" ${auth}`;
  }
  const bodies = {
    // A model with thinking levels shows the strongest one it takes, so the example shows the switch working.
    chat: { model: model.id, ...(model.efforts?.length ? { reasoning_effort: model.efforts.at(-1) } : {}), messages: [{ role: "user", content: "Hello" }] },
    embedding: { model: model.id, input: ["Hello"] },
    rerank: { model: model.id, query: "fruit", documents: ["apple", "chair"] },
    image: { model: model.id, ...Object.fromEntries(imageFields(model.id).filter((field) => !field.optional).map((field) => [field.name, field.type === "file" ? "<base64 of a picture>" : "a quiet hill"])) },
    speech: { model: model.id, input: "Hello" },
  };
  const path = KINDS.find(({ kind }) => kind === model.kind)?.path;
  const out = model.kind === "speech" ? " \\\n  -o speech.mp3" : "";
  return `curl ${base}/${path} \\\n  ${auth} \\\n  -H "Content-Type: application/json" \\\n  -d '${JSON.stringify(bodies[model.kind])}'${out}`;
}
