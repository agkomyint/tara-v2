import { describe, expect, test } from "bun:test";

import { gatewayTransport, type ChatMessage } from "@/lib/chat/transport";

const hello: ChatMessage[] = [{ id: "1", role: "user", text: "hello" }];
const event = (content: string) => `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`;

/** A gateway that streams `body` in pieces of `size` bytes, so characters get cut in half. */
function gateway(body: string, size = 5, status = 200) {
  const asked: { url: string; init?: RequestInit }[] = [];
  const bytes = new TextEncoder().encode(body);
  const transport = gatewayTransport(async (url, init) => {
    asked.push({ url, init });
    if (url === "/api/auth/token") return Response.json({ token: "t" });
    const stream = new ReadableStream({
      start(controller) {
        for (let at = 0; at < bytes.length; at += size) controller.enqueue(bytes.slice(at, at + size));
        controller.close();
      },
    });
    return new Response(stream, { status });
  });
  return { transport, asked };
}

async function read(transport: ReturnType<typeof gatewayTransport>) {
  let text = "";
  for await (const piece of transport.reply(hello, new AbortController().signal, "m")) text += piece;
  return text;
}

describe("gateway transport", () => {
  test("sends the history with a token and joins a stream cut anywhere", async () => {
    const { transport, asked } = gateway(`${event("Hi ")}${event("မင်္ဂလာပါ")}data: [DONE]\n\n`);
    expect(await read(transport)).toBe("Hi မင်္ဂလာပါ");
    const chat = asked.at(-1);
    expect(chat?.url).toBe("/v1/chat/completions");
    expect(new Headers(chat?.init?.headers).get("authorization")).toBe("Bearer t");
    expect(JSON.parse(String(chat?.init?.body))).toEqual({ model: "m", stream: true, messages: [{ role: "user", content: "hello" }] });
  });

  test("says what went wrong", async () => {
    await expect(read(gateway(JSON.stringify({ error: { message: "Insufficient credit" } }), 99, 402).transport)).rejects.toThrow("Insufficient credit");
    await expect(read(gateway(event("half")).transport)).rejects.toThrow("cut off");
    await expect(read(gateway("data: [DONE]\n\n").transport)).rejects.toThrow("no text");
  });
});
