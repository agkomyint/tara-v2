import { describe, expect, test } from "bun:test";

import { fromBase64, readEvents, toBase64 } from "@/lib/terminal-stream";

describe("terminal stream", () => {
  test("events split anywhere read the same", () => {
    const whole = "event: pid\ndata: 7\n\n: keep-alive\n\nevent: data\ndata: JCA=\n\n";
    const a = readEvents(whole);
    expect(a.events).toEqual([{ event: "pid", data: "7" }, { event: "data", data: "JCA=" }]);
    const first = readEvents(whole.slice(0, 20));
    const second = readEvents(first.rest + whole.slice(20));
    expect([...first.events, ...second.events]).toEqual(a.events);
  });

  test("text goes to base64 and back, accents and all", () => {
    expect(new TextDecoder().decode(fromBase64(toBase64("ls é\r")))).toBe("ls é\r");
  });
});
