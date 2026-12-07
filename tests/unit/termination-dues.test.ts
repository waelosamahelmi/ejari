import { describe, expect, it } from "vitest";
import {
  cancellableCurrentDues,
  resolveTerminationDues,
  terminationDueReason,
  TerminationDueError,
  type DueCharge,
} from "@/domain/termination-dues";

const ch = (o: Partial<DueCharge> & { id: string }): DueCharge => ({
  kind: "rent",
  period: "2026-12",
  amountFils: 200000,
  outstandingFils: 200000,
  ...o,
});
const all = [
  ch({ id: "cur" }),
  ch({ id: "prev", period: "2026-11" }),
  ch({ id: "part", outstandingFils: 100000 }),
  ch({ id: "pen", kind: "penalty" }),
  ch({ id: "next", period: "2027-01" }),
];

describe("cancellableCurrentDues", () => {
  it("lists only the fully unpaid current-month rent", () => {
    expect(cancellableCurrentDues(all, "2026-12", "2026-12").map((c) => c.id)).toEqual(["cur"]);
  });
  it("lists nothing when the move-out month is before the current month", () => {
    expect(cancellableCurrentDues(all, "2026-12", "2026-11")).toEqual([]);
  });
  it("keeps the charge when the move-out is later than the current month", () => {
    expect(cancellableCurrentDues(all, "2026-12", "2027-02").map((c) => c.id)).toEqual(["cur"]);
  });
  it("ignores a zero-amount charge", () => {
    expect(
      cancellableCurrentDues([ch({ id: "z", amountFils: 0, outstandingFils: 0 })], "2026-12", "2026-12"),
    ).toEqual([]);
  });
});

describe("resolveTerminationDues", () => {
  it("returns nothing for an empty request", () => {
    expect(resolveTerminationDues(all, "2026-12", "2026-12", [])).toEqual({ chargeIds: [], totalFils: 0 });
  });
  it("totals the chosen charge once", () => {
    expect(resolveTerminationDues(all, "2026-12", "2026-12", ["cur", "cur"])).toEqual({
      chargeIds: ["cur"],
      totalFils: 200000,
    });
  });
  it.each(["prev", "part", "pen", "next", "other"])("rejects %s", (id) => {
    expect(() => resolveTerminationDues(all, "2026-12", "2026-12", [id])).toThrow(TerminationDueError);
  });
  it("rejects the whole request when one id is bad", () => {
    expect(() => resolveTerminationDues(all, "2026-12", "2026-12", ["cur", "prev"])).toThrow(TerminationDueError);
  });
  it("builds a bounded reason", () => {
    expect(terminationDueReason("x", "2026-12-07")).toContain("2026-12-07");
    expect(terminationDueReason("y".repeat(900), "2026-12-07").length).toBe(500);
  });
});
