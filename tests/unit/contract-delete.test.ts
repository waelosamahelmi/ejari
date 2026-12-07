import { describe, expect, it } from "vitest";
import {
  canDeleteContract,
  contractDeleteBlockers,
  type ContractDeleteFacts,
} from "@/domain/contract-delete";

const clean: ContractDeleteFacts = {
  status: "active",
  securityDepositFils: 0,
  depositStatus: "none",
  payments: 0,
  collectionReceipts: 0,
  allocations: 0,
  adjustments: 0,
  discounts: 0,
  manualCharges: 0,
  legalCases: 0,
  renewals: 0,
  clearances: 0,
};

describe("contractDeleteBlockers", () => {
  it("allows a contract with no financial movement", () => {
    expect(canDeleteContract(clean)).toBe(true);
    expect(canDeleteContract({ ...clean, status: "notice_given" })).toBe(true);
    expect(canDeleteContract({ ...clean, status: "ended" })).toBe(true);
  });
  it.each([
    ["payments", { payments: 1 }],
    ["receipts", { collectionReceipts: 1 }],
    ["allocations", { allocations: 1 }],
    ["adjustments", { adjustments: 1 }],
    ["discounts", { discounts: 1 }],
    ["manualCharges", { manualCharges: 1 }],
    ["deposit", { securityDepositFils: 1000, depositStatus: "held" }],
    ["deposit", { depositStatus: "refunded" }],
    ["legal", { legalCases: 1 }],
    ["renewal", { renewals: 1 }],
    ["clearance", { clearances: 1 }],
  ] as const)("blocks on %s", (b, patch) => {
    expect(contractDeleteBlockers({ ...clean, ...patch })).toContain(b);
    expect(canDeleteContract({ ...clean, ...patch })).toBe(false);
  });
  it("blocks drafts, terminated and renewed contracts", () => {
    for (const status of ["draft", "terminated", "renewed"])
      expect(contractDeleteBlockers({ ...clean, status })).toEqual(["status"]);
  });
  it("reports every reason", () => {
    expect(contractDeleteBlockers({ ...clean, payments: 2, legalCases: 1 })).toEqual([
      "payments",
      "legal",
    ]);
  });
});
