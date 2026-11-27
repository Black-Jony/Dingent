import { describe, expect, it } from "vitest";
import { getPageNumbers } from "./genbase-pagination";

describe("getPageNumbers", () => {
  it("shows every page for a four-page result", () => {
    expect(getPageNumbers(4, 4)).toEqual([1, 2, 3, 4]);
    expect(getPageNumbers(1, 1)).toEqual([1]);
  });

  it("keeps large result sets bounded with first, last and surrounding pages", () => {
    expect(getPageNumbers(1, 214038)).toEqual([
      1,
      2,
      3,
      4,
      5,
      "ellipsis",
      214038,
    ]);
    expect(getPageNumbers(100, 214038)).toEqual([
      1,
      "ellipsis",
      98,
      99,
      100,
      101,
      102,
      "ellipsis",
      214038,
    ]);
    expect(getPageNumbers(214038, 214038)).toEqual([
      1,
      "ellipsis",
      214034,
      214035,
      214036,
      214037,
      214038,
    ]);
  });
});
