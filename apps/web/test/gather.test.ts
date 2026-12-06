import { describe, expect, test } from "bun:test";

import { codeFrom, languagesFrom } from "@/lib/gather/client";
import { ORBIT_APPS } from "@/lib/orbit/apps";
import { createPanelStore } from "@/stores/panel-store";

describe("Gather", () => {
  test("a code is read from what was typed or from a call's link", () => {
    expect(codeFrom(" KXM-4P7-QR2 ")).toBe("kxm-4p7-qr2");
    expect(codeFrom("https://www.taraspace.space/meet/kxm-4p7-qr2/?from=mail#top")).toBe("kxm-4p7-qr2");
    // Letters that look like others are not used, and nothing else is a code.
    expect([codeFrom("kxm-4p7-qr1"), codeFrom("kxm-4p7"), codeFrom("")]).toEqual([null, null, null]);
  });

  test("languages are listed once, in lower case, six at most", () => {
    expect(languagesFrom("English, Burmese; english ,")).toEqual(["english", "burmese"]);
    expect(languagesFrom("a,b,c,d,e,f,g")).toHaveLength(6);
  });

  test("a call Tara started is offered in Gather until the person signs out", () => {
    expect(ORBIT_APPS.gather.needsAccount).toBe(true);
    const store = createPanelStore(() => undefined, () => undefined);
    store.getState().reveal({ app: "gather", id: "kxm-4p7-qr2" }, true);
    expect(store.getState()).toMatchObject({ active: "gather", call: "kxm-4p7-qr2", open: true });
    // Looking for someone names no call and keeps the one already offered.
    store.getState().reveal({ app: "gather", id: "" }, true);
    expect(store.getState()).toMatchObject({ active: "gather", call: "kxm-4p7-qr2" });
    store.getState().reset();
    expect(store.getState().call).toBeNull();
  });
});
