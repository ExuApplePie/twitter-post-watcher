import { describe, expect, it } from "vitest";
import { matches } from "./matcher.js";

describe("matches", () => {
  it("is case-insensitive", () => {
    expect(matches("Bitcoin to the moon", ["bitcoin"])).toEqual(["bitcoin"]);
  });
  it("respects word boundaries by default", () => {
    expect(matches("catalog", ["cat"])).toEqual([]);
    expect(matches("a cat!", ["cat"])).toEqual(["cat"]);
  });
  it("allows substring mode", () => {
    expect(matches("catalog", ["cat"], false)).toEqual(["cat"]);
  });
  it("supports regex keywords", () => {
    expect(matches("release v2.3", ["/v\\d+\\.\\d+/"])).toEqual(["/v\\d+\\.\\d+/"]);
  });
  it("escapes literal specials", () => {
    expect(matches("price is $5", ["$5"], false)).toEqual(["$5"]);
  });
});
