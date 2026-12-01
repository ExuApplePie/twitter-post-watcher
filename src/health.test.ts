import { describe, expect, it } from "vitest";
import { Health } from "./health.js";

describe("Health", () => {
  it("alerts auth failures immediately, then not again until repeat interval", () => {
    let t = 0;
    const h = new Health(5, 1000, () => t);
    expect(h.failure(true)).toBe(true);
    expect(h.failure(true)).toBe(false);
    t = 1000;
    expect(h.failure(true)).toBe(true);
  });

  it("alerts other failures only at the threshold", () => {
    const h = new Health(3);
    expect(h.failure(false)).toBe(false);
    expect(h.failure(false)).toBe(false);
    expect(h.failure(false)).toBe(true);
    expect(h.failure(false)).toBe(false);
  });

  it("reports recovery once after an alert, never without one", () => {
    const h = new Health(2);
    expect(h.success()).toBe(false);
    h.failure(false);
    expect(h.success()).toBe(false); // failed once, never alerted
    h.failure(false);
    h.failure(false);
    expect(h.success()).toBe(true);
    expect(h.success()).toBe(false);
  });
});
