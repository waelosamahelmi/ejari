import { describe, expect, it } from "vitest";
import {
  canDeleteContract,
  contractDeleteBlockers,
  wipeHasMoney,
  type ContractDeleteFacts,
  type ContractWipeFacts,
} from "@/domain/contract-delete";

const clean: ContractDeleteFacts = {
  status: "active",
  legalCases: 0,
  renewals: 0,
};

const emptyWipe: ContractWipeFacts = {
  payments: 0,
  paymentsFils: 0,
  collectionReceipts: 0,
  receiptsFils: 0,
  discounts: 0,
  manualCharges: 0,
  securityDepositFils: 0,
  clearances: 0,
  charges: 0,
  units: 0,
};

describe("contractDeleteBlockers", () => {
  it("allows a live, ended or terminated contract, with or without money movement", () => {
    expect(canDeleteContract(clean)).toBe(true);
    expect(canDeleteContract({ ...clean, status: "notice_given" })).toBe(true);
    expect(canDeleteContract({ ...clean, status: "ended" })).toBe(true);
    expect(canDeleteContract({ ...clean, status: "terminated" })).toBe(true);
  });
  it("financial records are wiped, not blockers", () => {
    // Payments, receipts, discounts and deposits no longer block; the delete wipes them.
    expect(canDeleteContract(clean)).toBe(true);
  });
  it.each([
    ["legal", { legalCases: 1 }],
    ["renewal", { renewals: 1 }],
  ] as const)("blocks on %s", (b, patch) => {
    expect(contractDeleteBlockers({ ...clean, ...patch })).toContain(b);
    expect(canDeleteContract({ ...clean, ...patch })).toBe(false);
  });
  it("blocks drafts and renewed contracts", () => {
    for (const status of ["draft", "renewed"])
      expect(contractDeleteBlockers({ ...clean, status })).toEqual(["status"]);
  });
  it("reports every reason", () => {
    expect(contractDeleteBlockers({ ...clean, legalCases: 1, renewals: 1 })).toEqual([
      "legal",
      "renewal",
    ]);
  });
});

describe("wipeHasMoney", () => {
  it("is false for a clean contract", () => {
    expect(wipeHasMoney(emptyWipe)).toBe(false);
    expect(wipeHasMoney({ ...emptyWipe, charges: 12, units: 1 })).toBe(false);
  });
  it.each([
    { payments: 2, paymentsFils: 900000 },
    { collectionReceipts: 1, receiptsFils: 450000 },
    { discounts: 1 },
    { manualCharges: 1 },
    { securityDepositFils: 300000 },
  ])("is true when money records exist: %o", (patch) => {
    expect(wipeHasMoney({ ...emptyWipe, ...patch })).toBe(true);
  });
});
