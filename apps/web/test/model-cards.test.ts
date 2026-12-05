import { describe, expect, test } from "bun:test";
import type { ModelCard } from "@tara/sdk";

import { example, imageFields, priceLine } from "@/lib/models";

const card = (kind: ModelCard["kind"], pricing: ModelCard["pricing"], id = "m"): ModelCard => ({ id, owned_by: "Maker", kind, pricing });

describe("model cards", () => {
  test("says the price the way the model is charged", () => {
    expect(priceLine(card("chat", { per: "million", unit: "tokens", input_usd: "1", output_usd: "2" }))).toBe("$1 in · $2 out, per million tokens");
    expect(priceLine(card("embedding", { per: "million", unit: "tokens", input_usd: "0.02", output_usd: "0" }))).toBe("$0.02 per million tokens");
    expect(priceLine(card("image", { per: "request", unit: "image", usd: "0.040" }))).toBe("$0.040 per image");
  });

  test("asks for the picture each image tool works from", () => {
    expect(imageFields("stable-image-remove-background").map((field) => field.name)).toEqual(["image"]);
    expect(imageFields("stable-image-style-transfer").map((field) => field.name)).toEqual(["init_image", "style_image"]);
    expect(imageFields("stable-image-search-replace").map((field) => field.name)).toEqual(["image", "search_prompt", "prompt"]);
    expect(example(card("image", { per: "request", unit: "image", usd: "0.040" }, "stable-image-control-sketch"), "https://x/v1")).toContain("<base64 of a picture>");
  });

  test("shows a command for the model's own endpoint, without a key in it", () => {
    const price = { per: "request", unit: "search", usd: "0.005" } as const;
    expect(example(card("search", price, "exa-search"), "https://x/v1")).toContain("/v1/search?q=rust&provider=exa");
    const speech = example(card("speech", price, "polly-neural"), "https://x/v1");
    expect(speech).toContain("https://x/v1/audio/speech");
    expect(speech).toContain("$TARA_API_KEY");
    expect(speech).toContain("-o speech.mp3");
  });
});
