import { afterEach, describe, expect, test } from "bun:test";

import { hq, HqError } from "../lib/api.ts";

const real = globalThis.fetch;
afterEach(() => void (globalThis.fetch = real));
const answer = (status: number, body: unknown) => {
  globalThis.fetch = (async () => new Response(body === null ? null : JSON.stringify(body), { status })) as unknown as typeof fetch;
};

describe("calls to HQ", () => {
  test("an old sign-in asks for the passkey again", async () => {
    answer(403, { error: { message: "Confirm with your passkey to continue", type: "confirm_passkey" } });
    const error = await hq("/staff", {}).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(HqError);
    expect((error as HqError).needsPasskey).toBe(true);
  });

  test("a refusal keeps the core's words, and an empty answer is fine", async () => {
    answer(403, { error: { message: "You are not allowed to do this" } });
    await expect(hq("/staff")).rejects.toThrow("You are not allowed to do this");
    answer(204, null);
    expect(await hq<undefined>("/staff/remove", {})).toBeUndefined();
  });
});
