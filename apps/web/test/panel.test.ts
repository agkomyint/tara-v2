import { describe, expect, test } from "bun:test";

import { changesArtifacts } from "@/lib/artifacts/client";
import { buildRunnerHtml } from "@/lib/artifacts/runner";
import { MAX_PICTURES, pictureBudget, sizeWithin } from "@/lib/pictures";
import { createPanelStore } from "@/stores/panel-store";

function memory() {
  const items = new Map<string, string>();
  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
  };
}
const picture = (id: string) => ({ id, url: `data:image/png;base64,${id}`, name: id });

describe("Orbit", () => {
  test("is open on a wide screen until shut there, and shut on a small one", () => {
    const local = memory();
    const first = createPanelStore(() => local, () => undefined);
    first.getState().init(true);
    expect(first.getState().open).toBe(true);
    first.getState().setOpen(false, false);
    first.getState().init(true);
    expect(first.getState().open).toBe(true);
    first.getState().setOpen(false, true);
    const next = createPanelStore(() => local, () => undefined);
    next.getState().init(true);
    expect(next.getState().open).toBe(false);
    next.getState().init(false);
    expect(next.getState().open).toBe(false);
  });

  test("pictures waiting to be sent survive a reload and go on sign-out", () => {
    const local = memory();
    const session = memory();
    const make = () => createPanelStore(() => local, () => session);
    const store = make();
    for (let at = 0; at < MAX_PICTURES; at++) expect(store.getState().attach(picture(`p${at}`))).toBe(true);
    expect(store.getState().attach(picture("one-more"))).toBe(false);
    const reloaded = make();
    reloaded.getState().init(true);
    expect(reloaded.getState().attached).toHaveLength(MAX_PICTURES);
    reloaded.getState().reset();
    const after = make();
    after.getState().init(true);
    expect(after.getState().attached).toEqual([]);
  });

  test("closing the shown app goes to another", () => {
    const store = createPanelStore(() => undefined, () => undefined);
    store.getState().launch("paint");
    store.getState().launch("notes");
    store.getState().closeTab("notes");
    expect(store.getState().active).toBe("paint");
    store.getState().closeTab("paint");
    expect(store.getState().active).toBeNull();
  });

  test("an artifact Tara made gets its tab and a dot, without taking over", () => {
    const store = createPanelStore(() => undefined, () => undefined);
    store.getState().launch("notes");
    store.getState().artifactsChanged();
    expect(store.getState()).toMatchObject({ active: "notes", tabs: ["notes", "artifacts"], unseen: true, changed: 1 });
    store.getState().launch("artifacts");
    expect(store.getState().unseen).toBe(false);
    store.getState().setOpen(false, false);
    store.getState().artifactsChanged();
    expect(store.getState().unseen).toBe(true);
    store.getState().setOpen(true, false);
    expect(store.getState().unseen).toBe(false);
    store.getState().showArtifact("a1");
    expect(store.getState().artifact).toBe("a1");
    store.getState().reset();
    expect(store.getState()).toMatchObject({ artifact: null, unseen: false, tabs: [] });
  });

  test("only the tools that change artifacts refresh them", () => {
    expect(["create_artifact", "create_artifact_file", "edit_artifact", "delete_artifact_file"].every(changesArtifacts)).toBe(true);
    expect(["read_artifact", "list_artifacts", "web_search"].some(changesArtifacts)).toBe(false);
  });

  test("an artifact runs shut in: no network, and its code cannot close the script it travels in", () => {
    const html = buildRunnerHtml({ "App.jsx": 'export default () => "</script><b>"', "styles.css": "a{}</style><b>" });
    expect(html).toContain("connect-src 'none'");
    expect(html).not.toContain("</script><b>");
    expect(html).not.toContain("</style><b>");
  });

  test("one message's pictures fit in what the core remembers", () => {
    for (let count = 1; count <= MAX_PICTURES; count++) expect(pictureBudget(count) * count).toBeLessThan(600_000);
    expect(sizeWithin(4000, 3000, 1568)).toEqual({ width: 1568, height: 1176 });
    expect(sizeWithin(100, 50, 1568)).toEqual({ width: 100, height: 50 });
  });
});
