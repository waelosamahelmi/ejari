import { describe, expect, it } from "vitest";
import { compareUnitLabels, compareUnits, normalizeDigits } from "@/domain/unit-sort";

const sorted = (labels: string[]) => [...labels].sort(compareUnitLabels);

describe("normalizeDigits", () => {
  it("converts Arabic-Indic and Eastern Arabic-Indic digits", () => {
    expect(normalizeDigits("شقة ٧")).toBe("شقة 7");
    expect(normalizeDigits("شقة ۷")).toBe("شقة 7");
    expect(normalizeDigits("١٢٣")).toBe("123");
  });
});

describe("compareUnitLabels", () => {
  it("orders bare numbers numerically, not lexicographically", () => {
    expect(sorted(["10", "2", "1", "28", "7"])).toEqual(["1", "2", "7", "10", "28"]);
  });

  it("puts prefixed units after bare numbers, grouped by prefix", () => {
    expect(sorted(["محل 1", "7", "28", "1"])).toEqual(["1", "7", "28", "محل 1"]);
  });

  it("orders same-prefix units numerically", () => {
    expect(sorted(["شقة 10", "شقة 2", "شقة 1"])).toEqual(["شقة 1", "شقة 2", "شقة 10"]);
    expect(sorted(["محل 10", "محل 2"])).toEqual(["محل 2", "محل 10"]);
  });

  it("orders apartment labels before shop labels (Arabic collation)", () => {
    expect(sorted(["محل 1", "شقة 1"])).toEqual(["شقة 1", "محل 1"]);
  });

  it("treats Arabic-Indic digits as their numeric value", () => {
    expect(sorted(["شقة ١٠", "شقة ٢"])).toEqual(["شقة ٢", "شقة ١٠"]);
    expect(compareUnitLabels("٧", "7")).toBe(0);
  });

  it("orders numeric suffixes naturally", () => {
    expect(sorted(["1B", "1A", "1"])).toEqual(["1", "1A", "1B"]);
    expect(sorted(["شقة 1ب", "شقة 1أ"])).toEqual(["شقة 1أ", "شقة 1ب"]);
  });

  it("is stable for equal labels", () => {
    expect(compareUnitLabels("شقة 5", "شقة 5")).toBe(0);
  });
});

describe("compareUnits", () => {
  it("keeps stored order for labels without numbers (never alphabetized)", () => {
    const roof = { label: "السطح", sortOrder: 4 };
    const shop = { label: "محل", sortOrder: 1 };
    expect([roof, shop].sort(compareUnits)).toEqual([shop, roof]);
    // A numbered unit against an unnumbered one also keeps stored order.
    const seven = { label: "7", sortOrder: 2 };
    expect([roof, seven].sort(compareUnits)).toEqual([seven, roof]);
  });

  it("falls back to sortOrder for identical labels", () => {
    const a = { label: "1", sortOrder: 2 };
    const b = { label: "1", sortOrder: 1 };
    expect([a, b].sort(compareUnits)).toEqual([b, a]);
  });

  it("reproduces the client's building order: 1..28 then محل 1", () => {
    const labels = ["1", "2", "3", "4", "5", "6", "11", "12", "13", "28", "محل 1", "7", "8", "9", "10"];
    expect(sorted(labels)).toEqual([
      "1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11", "12", "13", "28", "محل 1",
    ]);
  });
});
