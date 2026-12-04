import { describe, expect, test } from "bun:test";

import { chatTitle, parseSessions, searchSessions, storageKey } from "@/lib/chat/sessions";
import type { ChatTransport } from "@/lib/chat/transport";
import { createWorkspaceStore } from "@/stores/workspace-store";

const user = { id: "u1", name: "Demo", email: "demo@example.com", image: null };

function setup(transport: ChatTransport, saved: Record<string, string> = {}) {
  const storage = { getItem: (key: string) => saved[key] ?? null, setItem: (key: string, value: string) => void (saved[key] = value) };
  const store = createWorkspaceStore({ transport, storage: () => storage });
  store.getState().setViewer({ status: "user", user });
  return { store, saved };
}

const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

const echo: ChatTransport = {
  async *reply(messages) {
    yield "You said: ";
    yield messages.at(-1)?.text ?? "";
  },
};

describe("chat sessions", () => {
  test("titles are short and capitalised", () => {
    expect(chatTitle("  why is the sky blue??  ")).toBe("Why is the sky blue");
    expect(chatTitle("word ".repeat(40)).length).toBeLessThanOrEqual(64);
    expect(chatTitle("???")).toBe("New session");
  });

  test("anything stored that is not a session is dropped", () => {
    expect(parseSessions("not json")).toEqual([]);
    expect(parseSessions(JSON.stringify([{ id: 1 }, null, { id: "a", title: "t", updatedAt: "x", messages: [] }]))).toHaveLength(1);
  });

  test("search needs every word", () => {
    const sessions = [{ id: "a", title: "Rice prices", updatedAt: "1", messages: [{ id: "m", role: "user" as const, text: "in Yangon" }] }];
    expect(searchSessions(sessions, "yangon rice")).toHaveLength(1);
    expect(searchSessions(sessions, "rice tokyo")).toHaveLength(0);
    expect(searchSessions(sessions, "  ")).toHaveLength(0);
  });
});

describe("workspace store", () => {
  test("a message starts a session, streams the reply and saves both under the person", async () => {
    const { store, saved } = setup(echo);
    const id = store.getState().send(null, " hello ");
    await settled();
    expect(store.getState().sessions[0]?.messages.map((message) => message.text)).toEqual(["hello", "You said: hello"]);
    expect(store.getState().workingIds).toEqual([]);
    expect(parseSessions(saved[storageKey("u1")] ?? null)[0]?.id).toBe(id);
  });

  test("a failed reply leaves a notice and no made-up answer", async () => {
    const { store } = setup({
      async *reply() {
        throw new Error("Insufficient credit");
      },
    });
    const id = store.getState().send(null, "hello");
    await settled();
    expect(store.getState().errors[id]).toBe("Insufficient credit");
    expect(store.getState().sessions[0]?.messages).toHaveLength(1);
  });

  test("stop ends the wait and drops what arrives later", async () => {
    let release = () => {};
    const { store } = setup({
      async *reply() {
        await new Promise<void>((resolve) => (release = resolve));
        yield "late";
      },
    });
    const id = store.getState().send(null, "hello");
    await settled();
    store.getState().stop(id);
    release();
    await settled();
    expect(store.getState().workingIds).toEqual([]);
    expect(store.getState().sessions[0]?.messages).toHaveLength(1);
  });

  test("rename and delete persist, and a guest sees nothing", async () => {
    const { store, saved } = setup(echo);
    const id = store.getState().send(null, "hello");
    await settled();
    store.getState().rename(id, " New name ");
    expect(parseSessions(saved[storageKey("u1")] ?? null)[0]?.title).toBe("New name");
    store.getState().setViewer({ status: "guest" });
    expect(store.getState().sessions).toEqual([]);
    store.getState().setViewer({ status: "user", user });
    store.getState().remove(id);
    expect(parseSessions(saved[storageKey("u1")] ?? null)).toEqual([]);
  });
});
