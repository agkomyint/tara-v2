import { describe, expect, it } from "bun:test";

import { createTara, TaraError } from "../src";

describe("sdk", () => {
  it("sends the key and returns the result", async () => {
    let seen: { url: string; auth: string | null } | undefined;
    const tara = createTara({
      baseUrl: "http://core/",
      apiKey: "k",
      fetch: async (url, init) => {
        seen = { url, auth: new Headers(init?.headers).get("authorization") };
        return Response.json({ result: { ok: 1 } });
      },
    });
    expect(await tara.tools.call("core.echo", {})).toEqual({ ok: 1 });
    expect(seen).toEqual({ url: "http://core/v1/tools/core.echo/call", auth: "Bearer k" });
  });

  it("turns an error answer into TaraError", async () => {
    const tara = createTara({ baseUrl: "http://core", apiKey: "k", fetch: async () => Response.json({ error: "no such tool" }, { status: 404 }) });
    await expect(tara.tools.call("x.y", {})).rejects.toEqual(new TaraError(404, "no such tool"));
  });
});
