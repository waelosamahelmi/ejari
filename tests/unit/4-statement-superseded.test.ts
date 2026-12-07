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

  it("keeps an unpaid old contract of the same tenant visible when nothing bills the month instead", () => {
    const ds = withOld("ended", false, true);
    const noSuccessor = { ...ds, contracts: ds.contracts.filter((c) => c.id !== live.id) };
    const s = monthlyStatement(new Index(noSuccessor), propertyId, period);
    expect(s.hiddenSuperseded).toHaveLength(0);
    expect(s.rows.some((r) => r.contractNo === "R-OLD-1")).toBe(true);
  });

  it("hides an unpaid terminated contract replaced by one live contract of the same tenant and units, and lists the amount left out", () => {
    const s = monthlyStatement(new Index(withOld("terminated", false, true)), propertyId, period);
    expect(s.rows).toHaveLength(clean.rows.length);
    expect(s.rows.some((r) => r.contractNo === "R-OLD-1")).toBe(false);
    expect(s.hiddenSuperseded).toHaveLength(1);
    expect(s.hiddenSuperseded[0]).toMatchObject({
      contractNo: "R-OLD-1",
      replacedByContractNo: live.contractNo,
    });
    expect(s.hiddenSuperseded[0]!.excludedDueFils).toBeGreaterThan(0);
    expect(s.totals.rentFils).toBe(clean.totals.rentFils);
  });

  it("keeps it visible when the old contract also carries an unpaid earlier month", () => {
    const ds = withOld("terminated", false, true);
    const prev = { ...ds.charges.find((c) => c.id === "old-charge")!, id: "old-prev", period: "2026-07", dueDate: "2026-07-01" };
    const s = monthlyStatement(new Index({ ...ds, charges: [...ds.charges, prev] }), propertyId, period);
    expect(s.hiddenSuperseded).toHaveLength(0);
    expect(s.rows.some((r) => r.contractNo === "R-OLD-1")).toBe(true);
  });

  it("keeps it visible when two live contracts of the same tenant and units could be the successor", () => {
    const ds = withOld("terminated", false, true);
    const second = { ...live, id: "live-2", contractNo: "R-LIVE-2" };
    const ch = ds.charges.find((c) => c.contractId === live.id && c.period === period)!;
    const s = monthlyStatement(
      new Index({ ...ds, contracts: [...ds.contracts, second], charges: [...ds.charges, { ...ch, id: "live-2-ch", contractId: "live-2" }] }),
      propertyId,
      period,
    );
    expect(s.hiddenSuperseded.filter((h) => h.replacedByContractNo)).toHaveLength(0);
  });

  it("keeps an unpaid old contract of a different tenant visible", () => {
    const s = monthlyStatement(new Index(withOld("terminated", false, false)), propertyId, period);
    expect(s.hiddenSuperseded).toHaveLength(0);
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

  // Fixture: a re-issued same-tenant contract. The old one has no charge this month and its August
  // receipt is fully allocated to its own July charge (arrears settled), unless overridden.
  function reissued(opts: {
    oldUnitIds?: string[];
    extraLive?: boolean;
    oldAugCharge?: boolean;
    allocate?: boolean;
    julyUnpaid?: boolean;
  } = {}) {
    const oldId = "old-contract-1";
    const charge = base.charges.find((c) => c.contractId === live.id && c.period === period)!;
    const payment = base.payments.find((p) => p.contractId === live.id)!;
    const oldContract = {
      ...live,
      id: oldId,
      contractNo: "R-OLD-1",
      status: "terminated" as const,
      unitIds: opts.oldUnitIds ?? live.unitIds,
    };
    const julyCharge = { ...charge, id: "old-july", contractId: oldId, period: "2026-07", dueDate: "2026-07-01" };
    const charges = [...base.charges, julyCharge];
    if (opts.oldAugCharge) charges.push({ ...charge, id: "old-aug", contractId: oldId });
    if (opts.julyUnpaid)
      charges.push({ ...charge, id: "old-june", contractId: oldId, period: "2026-06", dueDate: "2026-06-01" });
    const contracts = [...base.contracts, oldContract];
    const payments = [
      ...base.payments,
      { ...payment, id: "old-pay", contractId: oldId, receivedAt: "2026-08-02", amountFils: julyCharge.amountFils },
    ];
    const allocations = [...base.allocations];
    if (opts.allocate !== false)
      allocations.push({ paymentId: "old-pay", chargeId: "old-july", amountFils: julyCharge.amountFils });
    if (opts.extraLive)
      contracts.push({ ...live, id: "other-live", contractNo: "R-LIVE-2" });
    return { ...base, contracts, charges, payments, allocations } as Dataset;
  }

  it("folds a safe re-issue (same tenant, same units, receipt allocated): one row, merged ledger", () => {
    const s = monthlyStatement(new Index(reissued()), propertyId, period);
    expect(s.rows).toHaveLength(clean.rows.length);
    expect(s.totals.rentFils).toBe(clean.totals.rentFils);
    expect(s.totals.arrearsFils).toBe(clean.totals.arrearsFils);
    expect(s.totals.collectedFils).toBeGreaterThan(clean.totals.collectedFils);
    expect(s.hiddenSuperseded[0]).toMatchObject({ contractNo: "R-OLD-1", mergedIntoContractNo: live.contractNo });
  });

  it("carries the old contract's unpaid balance into the merged row's arrears (never understated)", () => {
    const charge0 = base.charges.find((c) => c.contractId === live.id && c.period === period)!;
    const s = monthlyStatement(new Index(reissued({ julyUnpaid: true })), propertyId, period);
    expect(s.rows).toHaveLength(clean.rows.length);
    expect(s.totals.arrearsFils).toBe(clean.totals.arrearsFils + charge0.amountFils);
  });

  it("keeps separate rows when the old contract also billed this month", () => {
    const s = monthlyStatement(new Index(reissued({ oldAugCharge: true })), propertyId, period);
    expect(s.hiddenSuperseded.filter((h) => h.mergedIntoContractNo)).toHaveLength(0);
    expect(s.rows).toHaveLength(clean.rows.length + 1);
  });

  it("keeps separate rows when the old receipt is not allocated to its charges", () => {
    const s = monthlyStatement(new Index(reissued({ allocate: false })), propertyId, period);
    expect(s.hiddenSuperseded.filter((h) => h.mergedIntoContractNo)).toHaveLength(0);
    expect(s.rows).toHaveLength(clean.rows.length + 1);
    expect(s.totals.collectedFils).toBeGreaterThan(clean.totals.collectedFils);
  });

  it("does not fold when the unit sets differ (old contract has an extra unit)", () => {
    const extra = base.units.find((u) => u.propertyId === propertyId && !live.unitIds.includes(u.id))!;
    const s = monthlyStatement(
      new Index(reissued({ oldUnitIds: [...live.unitIds, extra.id] })),
      propertyId,
      period,
    );
    expect(s.hiddenSuperseded.filter((h) => h.mergedIntoContractNo)).toHaveLength(0);
    expect(s.rows.some((r) => r.unitIds.includes(extra.id))).toBe(true);
  });

  it("does not fold when two live contracts could be the replacement", () => {
    const s = monthlyStatement(new Index(reissued({ extraLive: true })), propertyId, period);
    expect(s.hiddenSuperseded.filter((h) => h.mergedIntoContractNo)).toHaveLength(0);
  });
});

describe("same tenant on the same unit under two contracts that cannot be merged", () => {
  it("keeps both rows with their amounts and labels each when the old contract carries a payment", () => {
    const clean = monthlyStatement(new Index(base), propertyId, period);
    // Old contract with its own charge this month AND a payment: not foldable, not hideable.
    const s = monthlyStatement(new Index(withOld("terminated", true, true)), propertyId, period);
    expect(s.rows).toHaveLength(clean.rows.length + 1);
    expect(s.totals.rentFils).toBeGreaterThan(clean.totals.rentFils);
    const dup = s.rows.filter((r) => r.sameTenantOtherContractNos?.length);
    expect(dup).toHaveLength(2);
    expect(dup.find((r) => r.contractNo === "R-OLD-1")!.sameTenantOtherContractNos).toEqual([live.contractNo]);
    expect(clean.rows.every((r) => !r.sameTenantOtherContractNos)).toBe(true);
  });
});
