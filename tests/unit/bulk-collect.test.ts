import { describe, expect, it } from "vitest";
import { reviewBulkCollection, type BulkReceiptInput } from "@/domain/bulk-collect";

const r = (id: string, o: Partial<BulkReceiptInput> = {}): BulkReceiptInput => ({
  id,
  status: "prepared",
  amountFils: 280_000,
  tenantName: "شركة س",
  unitLabels: id,
  documentNo: `RC-${id}`,
  periods: ["2026-12"],
  ...o,
});

describe("reviewBulkCollection", () => {
  it("totals prepared receipts exactly", () => {
    const v = reviewBulkCollection([r("1"), r("2", { amountFils: 480_001 })]);
    expect(v.totalFils).toBe(760_001);
    expect(v.collectable).toHaveLength(2);
    expect(v.mixedTenants).toBe(false);
  });
  it("never drops a non-prepared receipt silently", () => {
    const v = reviewBulkCollection([r("1"), r("2", { status: "collected" }), r("3", { status: "void" })]);
    expect(v.collectable.map((x) => x.id)).toEqual(["1"]);
    expect(v.skipped.map((x) => x.id)).toEqual(["2", "3"]);
    expect(v.totalFils).toBe(280_000);
  });
  it("flags more than one tenant", () => {
    const v = reviewBulkCollection([r("1"), r("2", { tenantName: "آخر" })]);
    expect(v.mixedTenants).toBe(true);
    expect(v.tenantNames).toHaveLength(2);
  });
});
