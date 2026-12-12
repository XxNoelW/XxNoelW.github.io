import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CATALOG, CATEGORIES, recommend } from "./recommend.ts";

describe("recommend", () => {
  it("finds music in Hungarian and English, with one best fit", () => {
    for (const q of ["zene", "zenét hallgatnék", "music"]) {
      const r = recommend(q);
      assert.deepEqual(r.categories, ["music"]);
      assert.equal(r.results.filter((s) => s.best).length, 1);
      assert.equal(r.results[0].best, true);
    }
  });

  it("keeps to the price range, converted from forints", () => {
    const r = recommend("film", { max: 4000, currency: "HUF" }); // ~ $11.6
    assert.ok(r.results.length > 0);
    for (const s of r.results) assert.ok(s.usd <= 11.61);
    assert.equal(r.results.every((s) => s.currency === "HUF"), true);
    assert.equal(r.results.some((s) => s.id === "netflix"), false);
  });

  it("a minimum leaves out free plans", () => {
    const r = recommend("vpn", { min: 1, currency: "USD" });
    assert.equal(r.results.some((s) => s.usd === 0), false);
    assert.equal(recommend("vpn").results.some((s) => s.usd === 0), true);
  });

  it("a service name brings up cheaper alternatives in its category", () => {
    const r = recommend("netflix", { max: 9 });
    assert.ok(r.categories.includes("video"));
    assert.equal(r.results.some((s) => s.name !== "Netflix"), true);
  });

  it("returns nothing for gibberish or too short text", () => {
    assert.deepEqual(recommend("x").results, []);
    assert.deepEqual(recommend("qqqzzz").results, []);
  });

  it("the catalogue is well formed", () => {
    const ids = new Set<string>();
    for (const s of CATALOG) {
      assert.equal(ids.has(s.id), false);
      ids.add(s.id);
      assert.equal(CATEGORIES.some((c) => c.id === s.cat), true);
      assert.equal(s.url.startsWith("https://"), true);
      assert.ok(s.usd >= 0);
    }
  });
});
