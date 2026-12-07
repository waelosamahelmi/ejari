import { describe, expect, it } from "vitest";
import { chargeBreakdown, slipBreakdown } from "@/domain/slip-breakdown";
import { formatPeriod } from "@/domain/dates";

describe("slipBreakdown", () => {
  const ch = (id: string, amount: number, paid: number, adj: number) => ({
    id,
    amountFils: amount,
    allocatedFils: paid,
    adjustedFils: adj,
    outstandingFils: Math.max(amount - paid - adj, 0),
  });
  it("shows rent, discount, paid and due that add up to the slip amount", () => {
    const b = slipBreakdown(
      [ch("a", 300000, 0, 50000)],
      [{ chargeId: "a", kind: "discount", amountFils: 50000 }],
      250000,
    );
    expect(b).toEqual({
      chargesFils: 300000,
      discountFils: 50000,
      otherAdjustmentsFils: 0,
      paidFils: 0,
      dueFils: 250000,
    });
  });
  it("keeps a real one-fils balance visible with the discount that caused it", () => {
    const b = slipBreakdown(
      [ch("a", 300000, 0, 299999)],
      [{ chargeId: "a", kind: "discount", amountFils: 299999 }],
      1,
    );
    expect(b?.dueFils).toBe(1);
    expect(b?.discountFils).toBe(299999);
  });
  it("separates write-offs from discounts and counts payments", () => {
    const b = slipBreakdown(
      [ch("a", 100000, 20000, 30000)],
      [
        { chargeId: "a", kind: "discount", amountFils: 10000 },
        { chargeId: "a", kind: "write_off", amountFils: 20000 },
      ],
      50000,
    );
    expect(b).toMatchObject({ discountFils: 10000, otherAdjustmentsFils: 20000, paidFils: 20000 });
  });
  it("returns null when the books moved since the slip was prepared", () => {
    expect(slipBreakdown([ch("a", 300000, 100000, 0)], [], 300000)).toBeNull();
  });
  it("returns null instead of a breakdown that does not add up", () => {
    expect(slipBreakdown([ch("a", 100000, 150000, 0)], [], 0)).toBeNull();
  });
});

describe("chargeBreakdown (paid receipt)", () => {
  const ch = (id: string, amount: number, paid: number, adj: number) => ({
    id,
    amountFils: amount,
    allocatedFils: paid,
    adjustedFils: adj,
    outstandingFils: Math.max(amount - paid - adj, 0),
  });
  it("reports rent, discount and paid on a fully paid month, with nothing due", () => {
    const b = chargeBreakdown(
      [ch("a", 300000, 250000, 50000)],
      [{ chargeId: "a", kind: "discount", amountFils: 50000 }],
    );
    expect(b).toEqual({
      chargesFils: 300000,
      discountFils: 50000,
      otherAdjustmentsFils: 0,
      paidFils: 250000,
      dueFils: 0,
    });
  });
  it("ignores adjustments on other charges and returns null without charges", () => {
    const b = chargeBreakdown(
      [ch("a", 100000, 100000, 0)],
      [{ chargeId: "other", kind: "discount", amountFils: 99999 }],
    );
    expect(b?.discountFils).toBe(0);
    expect(chargeBreakdown([], [])).toBeNull();
  });
});

describe("slip period line", () => {
  it("formats each month once, with the year once per month", () => {
    expect(formatPeriod("2026-12", "ar")).toBe("ديسمبر 2026");
    expect(formatPeriod("2026-12", "en")).toBe("December 2026");
  });
});
