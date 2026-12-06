import { describe, expect, test } from "bun:test";

import { explore, orbitApps, partners, providers } from "@/components/marketing/landing/platform-data";

describe("landing page data", () => {
  test("partners are unique, link out, and have a valid join date", () => {
    expect(new Set(partners.map((partner) => partner.key)).size).toBe(partners.length);
    for (const partner of partners) {
      expect(partner.href).toStartWith("https://");
      expect(Number.isNaN(Date.parse(partner.joined))).toBe(false);
    }
  });

  test("Orbit apps and providers are unique, and providers link to the docs", () => {
    expect(new Set(orbitApps.map((app) => app.name)).size).toBe(orbitApps.length);
    expect(new Set(providers.map((item) => item.name)).size).toBe(providers.length);
    for (const item of providers) expect(item.href).toStartWith("/docs/");
  });

  test("explore cards are unique and link to pages inside the app", () => {
    expect(new Set(explore.map((item) => item.key)).size).toBe(explore.length);
    for (const item of explore) {
      expect(item.href).toStartWith("/");
      expect(item.title && item.body && item.linkLabel).toBeTruthy();
    }
  });
});
