import { describe, expect, it } from "vitest";
import { buildDemoData, demoDataset } from "@/demo/demo-data";
import { Index, monthlyStatement, type Dataset } from "@/domain/reports";

const demo = buildDemoData();
const base = demoDataset(demo);
const propertyId = demo.properties.find((p) => p.name.startsWith("الجابرية"))!.id;
const period = "2026-08";
const live = base.contracts.find(
  (c) => c.propertyId === propertyId && c.status === "active" && c.unitIds.length === 1,
)!;

function withOld(status: "terminated" | "ended", paid: boolean, sameTenant = false) {
  const oldId = "old-contract-1";
  const oldContract = {
    ...live,
    id: oldId,
    contractNo: "R-OLD-1",
    status,
    tenantId: sameTenant ? live.tenantId : "other-tenant",
  };
  const charge = base.charges.find((c) => c.contractId === live.id && c.period === period)!;
  const payment = base.payments.find((p) => p.contractId === live.id)!;
  const ds: Dataset = {
    ...base,
    contracts: [...base.contracts, oldContract],
    charges: [...base.charges, { ...charge, id: "old-charge", contractId: oldId }],
    payments: paid
      ? [...base.payments, { ...payment, id: "old-pay", contractId: oldId, receivedAt: "2026-08-02" }]
      : base.payments,
  };
  return ds;
}

describe("statement hides old/duplicate contracts that never received a payment", () => {
  const clean = monthlyStatement(new Index(base), propertyId, period);

  it("keeps an unpaid terminated contract visible and in the arrears totals (possible real debt)", () => {
    const s = monthlyStatement(new Index(withOld("terminated", false)), propertyId, period);
    expect(s.hiddenSuperseded).toHaveLength(0);
    expect(s.rows).toHaveLength(clean.rows.length + 1);
    expect(s.totals.rentFils).toBeGreaterThan(clean.totals.rentFils);
    expect(s.totals.arrearsFils).toBeGreaterThan(clean.totals.arrearsFils);
  });

  it("keeps an unpaid old contract of the same tenant visible", () => {
    const s = monthlyStatement(new Index(withOld("ended", false, true)), propertyId, period);
    expect(s.hiddenSuperseded).toHaveLength(0);
    expect(s.totals.arrearsFils).toBeGreaterThan(clean.totals.arrearsFils);
  });

  it("hides a replaced old contract that owes nothing (no charges) and lists it in the note", () => {
    const ds = withOld("terminated", false);
    const noCharges = { ...ds, charges: ds.charges.filter((c) => c.id !== "old-charge") };
    const s = monthlyStatement(new Index(noCharges), propertyId, period);
    expect(s.rows).toHaveLength(clean.rows.length);
    expect(s.totals.rentFils).toBe(clean.totals.rentFils);
    expect(s.totals.arrearsFils).toBe(clean.totals.arrearsFils);
    expect(s.hiddenSuperseded).toHaveLength(1);
    expect(s.hiddenSuperseded[0]).toMatchObject({ contractNo: "R-OLD-1", status: "terminated" });
  });

  it("keeps an old contract that has a payment visible", () => {
    const s = monthlyStatement(new Index(withOld("ended", true)), propertyId, period);
    expect(s.hiddenSuperseded).toHaveLength(0);
    expect(s.rows).toHaveLength(clean.rows.length + 1);
  });

  it("never hides a live contract", () => {
    expect(clean.hiddenSuperseded).toHaveLength(0);
  });

  it("does not hide a closed unpaid contract that nothing replaced", () => {
    const ds = withOld("terminated", false);
    const alone = {
      ...ds,
      contracts: ds.contracts.filter((c) => c.id !== live.id),
    };
    const s = monthlyStatement(new Index(alone), propertyId, period);
    expect(s.hiddenSuperseded).toHaveLength(0);
  });

  it("folds a paid terminated same-tenant contract into its replacement: one row, receipts merged", () => {
    const ds = withOld("terminated", true, true);
    const chargeVoided = { ...ds, charges: ds.charges.filter((c) => c.id !== "old-charge") };
    const s = monthlyStatement(new Index(chargeVoided), propertyId, period);
    expect(s.rows).toHaveLength(clean.rows.length);
    expect(s.totals.rentFils).toBe(clean.totals.rentFils);
    expect(s.totals.arrearsFils).toBe(clean.totals.arrearsFils);
    expect(s.totals.collectedFils).toBeGreaterThan(clean.totals.collectedFils);
    expect(s.hiddenSuperseded).toHaveLength(1);
    expect(s.hiddenSuperseded[0]).toMatchObject({
      contractNo: "R-OLD-1",
      status: "terminated",
      mergedIntoContractNo: live.contractNo,
    });
  });

  it("carries a folded contract's unpaid charges into the replacement row's arrears (never understated)", () => {
    const s = monthlyStatement(new Index(withOld("terminated", true, true)), propertyId, period);
    expect(s.rows).toHaveLength(clean.rows.length);
    expect(s.totals.arrearsFils).toBeGreaterThan(clean.totals.arrearsFils);
    expect(s.totals.collectedFils).toBeGreaterThan(clean.totals.collectedFils);
    expect(s.hiddenSuperseded[0]?.mergedIntoContractNo).toBe(live.contractNo);
  });
});
