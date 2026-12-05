/** Opt-in voiding of a contract's collections while terminating it (explicit, never automatic). */

export interface VoidablePayment {
  id: string;
  amountFils: number;
  voided: boolean;
}
export interface VoidableReceipt {
  id: string;
  amountFils: number;
  status: string;
}

export class TerminationVoidError extends Error {
  constructor(public code: "validation") {
    super(code);
  }
}

/**
 * Every requested id must be a live payment / prepared receipt of THIS contract.
 * Anything else (other contract, already voided, collected receipt) rejects the whole request,
 * so nothing is voided by accident.
 */
export function resolveTerminationVoids(
  payments: readonly VoidablePayment[],
  receipts: readonly VoidableReceipt[],
  paymentIds: readonly string[],
  receiptIds: readonly string[],
) {
  const pIds = [...new Set(paymentIds)];
  const rIds = [...new Set(receiptIds)];
  const pMap = new Map(payments.filter((p) => !p.voided).map((p) => [p.id, p]));
  const rMap = new Map(receipts.filter((r) => r.status === "prepared").map((r) => [r.id, r]));
  const ps = pIds.map((id) => pMap.get(id));
  const rs = rIds.map((id) => rMap.get(id));
  if (ps.some((p) => !p) || rs.some((r) => !r)) throw new TerminationVoidError("validation");
  const pl = ps as VoidablePayment[];
  const rl = rs as VoidableReceipt[];
  return {
    paymentIds: pl.map((p) => p.id),
    receiptIds: rl.map((r) => r.id),
    totalFils:
      pl.reduce((a, p) => a + p.amountFils, 0) + rl.reduce((a, r) => a + r.amountFils, 0),
  };
}

export const terminationVoidReason = (reason: string, moveOutDate: string) =>
  `فسخ العقد ${moveOutDate}: ${reason}`.slice(0, 500);
