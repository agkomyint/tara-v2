import { describe, expect, test } from "bun:test";

import { parseCredit, parsePhotos } from "@/lib/orbit/openverse";
import { parsePrefs } from "@/lib/orbit/prefs";

const id = "3a4db57a-2918-4ea8-96a2-41310adc6f66";
const result = { id, title: "mountain", creator: "someone", license: "by", license_version: "2.0", foreign_landing_url: "https://example.com/p", thumbnail: "https://elsewhere.example/x.jpg" };

describe("online wallpapers", () => {
  test("keeps the credit and makes the picture address itself", () => {
    expect(parsePhotos({ results: [result] })).toEqual([{ id, thumb: `https://api.openverse.org/v1/images/${id}/thumb/`, credit: { title: "mountain", creator: "someone", license: "CC BY 2.0", page: "https://example.com/p" } }]);
  });

  test("drops what has a strange id or no web page to credit", () => {
    expect(parsePhotos({ results: [{ ...result, id: "../x" }, { ...result, foreign_landing_url: "javascript:alert(1)" }, null] })).toEqual([]);
    expect(parsePhotos("nonsense")).toEqual([]);
    expect(parseCredit({ page: "http://example.com" })).toBeNull();
  });

  test("a saved credit goes only with a photo", () => {
    const credit = { title: "t", creator: "c", license: "CC0", page: "https://example.com" };
    expect(parsePrefs(JSON.stringify({ credit })).credit).toBeNull();
    expect(parsePrefs(JSON.stringify({ photo: "data:image/jpeg;base64,AA==", credit })).credit).toEqual(credit);
  });
});
