import { describe, expect, test } from "bun:test";

import { examplePrompts, explore, ledger, partners, stack, statusLabels, taraModels } from "@/components/marketing/landing/platform-data";

describe("landing page data", () => {
  test("ledger keys are unique and every status has a label", () => {
    expect(new Set(ledger.map((entry) => entry.key)).size).toBe(ledger.length);
    for (const entry of ledger) expect(statusLabels[entry.status]).toBeTruthy();
  });

  test("every link has a label, and nothing private is linked", () => {
    for (const entry of ledger) {
      expect(Boolean(entry.href)).toBe(Boolean(entry.hrefLabel));
      if (entry.status === "private") expect(entry.href).toBeUndefined();
      if (entry.status === "public") expect(entry.href).toStartWith("https://github.com/");
    }
  });

  test("Tara model ids are unique, namespaced and priced in ascending order", () => {
    expect(new Set(taraModels.map((model) => model.id)).size).toBe(taraModels.length);
    const inputs = taraModels.map((model) => Number(model.input));
    for (const model of taraModels) {
      expect(model.id).toStartWith("tara/");
      expect(Number(model.output)).toBeGreaterThan(Number(model.input));
    }
    expect(inputs).toEqual([...inputs].sort((a, b) => a - b));
  });

  test("stack layers and items are unique, and every tool sits in one layer", () => {
    const names = stack.flatMap((layer) => layer.items.map((item) => item.name));
    expect(new Set(stack.map((layer) => layer.layer)).size).toBe(stack.length);
    expect(new Set(names).size).toBe(names.length);
    for (const entry of ledger) {
      if (!entry.href || entry.key === "taraspace") continue;
      expect(stack.flatMap((layer) => layer.items).some((item) => item.href === entry.href)).toBe(true);
    }
  });

  test("partners are unique, link out, and have a valid join date", () => {
    expect(new Set(partners.map((partner) => partner.key)).size).toBe(partners.length);
    for (const partner of partners) {
      expect(partner.href).toStartWith("https://");
      expect(Number.isNaN(Date.parse(partner.joined))).toBe(false);
    }
  });

  test("example prompts are non-empty and distinct", () => {
    expect(new Set(examplePrompts).size).toBe(examplePrompts.length);
    for (const prompt of examplePrompts) expect(prompt.trim().length).toBeGreaterThan(0);
  });

  test("explore cards are unique and link to pages inside the app", () => {
    expect(new Set(explore.map((item) => item.key)).size).toBe(explore.length);
    for (const item of explore) {
      expect(item.href).toStartWith("/");
      expect(item.title && item.body && item.linkLabel).toBeTruthy();
    }
  });
});
