import { describe, expect, it } from "vitest";
import { appendNote, canCancelSecurityDeposit, depositCancelNote } from "@/domain/deposit-cancel";

const base = { status: "active", securityDepositFils: 300_000, depositStatus: "held" };

describe("canCancelSecurityDeposit", () => {
  it("allows a held deposit on a live contract", () => {
    expect(canCancelSecurityDeposit(base)).toBe(true);
    expect(canCancelSecurityDeposit({ ...base, status: "notice_given" })).toBe(true);
  });
  it("refuses settled, empty or ended cases", () => {
    expect(canCancelSecurityDeposit({ ...base, depositStatus: "refunded" })).toBe(false);
    expect(canCancelSecurityDeposit({ ...base, depositStatus: "forfeited" })).toBe(false);
    expect(canCancelSecurityDeposit({ ...base, securityDepositFils: 0 })).toBe(false);
    expect(canCancelSecurityDeposit({ ...base, status: "terminated" })).toBe(false);
    expect(canCancelSecurityDeposit({ ...base, status: "draft" })).toBe(false);
  });
});

describe("depositCancelNote", () => {
  it("keeps amount, date and reason; appends to existing notes", () => {
    const n = depositCancelNote(300_000, " wrong amount ", "2026-12-06");
    expect(n).toContain("2026-12-06");
    expect(n).toContain("wrong amount");
    expect(n).toContain("300");
    expect(appendNote("old", n)).toBe(`old\n${n}`);
    expect(appendNote(null, n)).toBe(n);
  });
});
