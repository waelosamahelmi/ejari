import { describe, expect, it } from "vitest";
import { buildDemoData, demoDataset } from "@/demo/demo-data";
import { Index, monthlyStatement, type Dataset } from "@/domain/reports";

const demo = buildDemoData();
const base = demoDataset(demo);
const propertyId = demo.properties.find((p) => p.name.startsWith("الجابرية"))!.id;
const period = "2026-08";

// The client's building 17140: units were created in the order 1..6, 11..28,
// محل 1, then 7..10, so sort_order no longer matches the label order.
describe("statement orders units naturally by label", () => {
  it("lists rows 1..10, 11..28, then محل 1 even when sort_order is creation order", () => {
    const labels = [
      "1", "2", "3", "4", "5", "6", "11", "12", "13", "14", "15", "16", "17", "18",
      "19", "20", "21", "22", "23", "24", "25", "26", "27", "28", "محل 1", "7", "8", "9", "10",
    ];
    const units = labels.map((label, i) => ({
      id: `u-${label}`,
      propertyId,
      label,
      sortOrder: i + 1,
      type: (label.startsWith("محل") ? "shop" : "apartment") as "shop" | "apartment",
      askingRentFils: 0,
      active: true,
    }));
    const ds: Dataset = { ...base, units, contracts: [] };
    const s = monthlyStatement(new Index(ds), propertyId, period);
    const wanted = [
      "1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11", "12", "13", "14",
      "15", "16", "17", "18", "19", "20", "21", "22", "23", "24", "25", "26", "27", "28", "محل 1",
    ];
    expect(s.rows.map((r) => r.unitLabels)).toEqual(wanted);
    expect(s.rows.every((r) => r.vacant)).toBe(true);
  });

  it("keeps the demo statement in its stored order (Arabic word labels, no digits)", () => {
    const s = monthlyStatement(new Index(base), propertyId, period);
    const byStoredOrder = [...s.rows].sort((a, b) => a.sortOrder - b.sortOrder);
    expect(s.rows.map((r) => r.unitLabels)).toEqual(byStoredOrder.map((r) => r.unitLabels));
    expect(s.rows[0]!.unitLabels).toBe("واحد");
    expect(s.totals.rentFils).toBeGreaterThan(0);
  });
});
