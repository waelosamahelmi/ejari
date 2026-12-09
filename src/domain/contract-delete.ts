/**
 * "Delete contract" (مسح العقد) wipes the contract and every transaction that happened on it,
 * as if it never existed: payments, collection receipts, allocations, discounts, deposit,
 * charges and adjustments all go with it. The only hard blockers are records the database
 * itself refuses to lose silently: a legal case, a renewal into a successor contract, or a
 * draft (which has its own lighter delete). Pure rules, shared by the server action
 * (authoritative re-check) and the UI (explanation).
 */
export type DeleteBlocker = "status" | "legal" | "renewal";

export interface ContractDeleteFacts {
  status: string;
  legalCases: number;
  /** Contracts renewed from this one. */
  renewals: number;
}

/** Everything the wipe removes, for the confirmation sheet and the audit snapshot. */
export interface ContractWipeFacts {
  /** All payments of the contract, voided or not. */
  payments: number;
  /** Sum of live (non-voided) payments, fils. */
  paymentsFils: number;
  /** Collection receipts / slips of the contract, any status. */
  collectionReceipts: number;
  /** Sum of non-void receipts, fils. */
  receiptsFils: number;
  discounts: number;
  /** Charges other than the auto-generated rent / free / fixed-electricity ones. */
  manualCharges: number;
  securityDepositFils: number;
  clearances: number;
  /** Generated + manual charges removed by cascade. */
  charges: number;
  units: number;
}

/** Drafts have their own delete; a renewed contract's successor holds the renewed_from FK. */
const DELETABLE_STATUSES = ["active", "notice_given", "ended", "terminated"];

export function contractDeleteBlockers(f: ContractDeleteFacts): DeleteBlocker[] {
  const out: DeleteBlocker[] = [];
  if (!DELETABLE_STATUSES.includes(f.status)) out.push("status");
  if (f.legalCases > 0) out.push("legal");
  if (f.renewals > 0) out.push("renewal");
  return out;
}

export function canDeleteContract(f: ContractDeleteFacts): boolean {
  return contractDeleteBlockers(f).length === 0;
}

/** True when the wipe touches any financial record (drives a stronger warning in the UI). */
export function wipeHasMoney(w: ContractWipeFacts): boolean {
  return (
    w.payments > 0 ||
    w.collectionReceipts > 0 ||
    w.discounts > 0 ||
    w.manualCharges > 0 ||
    w.securityDepositFils > 0
  );
}

export const AUTO_CHARGE_KINDS = ["rent", "free", "electricity_fixed"] as const;
