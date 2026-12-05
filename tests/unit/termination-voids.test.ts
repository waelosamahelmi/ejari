import { describe, expect, it } from "vitest";
import {
  resolveTerminationVoids,
  terminationVoidReason,
  TerminationVoidError,
} from "@/domain/termination-voids";

const pays = [
  { id: "p1", amountFils: 100000, voided: false },
  { id: "p2", amountFils: 50000, voided: true },
];
const recs = [
  { id: "r1", amountFils: 70000, status: "prepared" },
  { id: "r2", amountFils: 30000, status: "collected" },
];

describe("resolveTerminationVoids", () => {
  it("returns nothing for an empty request", () => {
    expect(resolveTerminationVoids(pays, recs, [], [])).toEqual({
      paymentIds: [],
      receiptIds: [],
      totalFils: 0,
    });
  });
  it("totals the chosen live payments and prepared receipts", () => {
    const r = resolveTerminationVoids(pays, recs, ["p1", "p1"], ["r1"]);
    expect(r.paymentIds).toEqual(["p1"]);
    expect(r.totalFils).toBe(170000);
  });
  it("rejects ids of another contract", () => {
    expect(() => resolveTerminationVoids(pays, recs, ["other"], [])).toThrow(TerminationVoidError);
  });
  it("rejects an already voided payment", () => {
    expect(() => resolveTerminationVoids(pays, recs, ["p2"], [])).toThrow(TerminationVoidError);
  });
  it("rejects a collected receipt (void its payment instead)", () => {
    expect(() => resolveTerminationVoids(pays, recs, [], ["r2"])).toThrow(TerminationVoidError);
  });
  it("builds a bounded reason", () => {
    expect(terminationVoidReason("x", "2026-12-05")).toContain("2026-12-05");
    expect(terminationVoidReason("y".repeat(900), "2026-12-05").length).toBe(500);
  });
});
