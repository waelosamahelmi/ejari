/**
 * "Delete contract" is only for a pure data-entry mistake: a contract that never carried any
 * financial movement. Anything else stays terminate-only. Pure rules, shared by the server action
 * (authoritative re-check) and the UI (explanation).
 */
export type DeleteBlocker =
  | "status"
  | "payments"
  | "receipts"
  | "allocations"
  | "adjustments"
  | "discounts"
  | "manualCharges"
  | "deposit"
  | "legal"
  | "renewal"
  | "clearance";

export interface ContractDeleteFacts {
  status: string;
  securityDepositFils: number;
  depositStatus: string;
  /** All payments of the contract, voided or not. */
  payments: number;
  /** All collection receipts / slips of the contract, any status (prepared, collected, void). */
  collectionReceipts: number;
  allocations: number;
  adjustments: number;
  discounts: number;
  /** Charges other than the auto-generated rent / free / fixed-electricity ones. */
  manualCharges: number;
  legalCases: number;
  /** Contracts renewed from this one. */
  renewals: number;
  clearances: number;
}

/** Statuses a mistaken contract can be in. Drafts have their own delete; renewed ones have a successor. */
const DELETABLE_STATUSES = ["active", "notice_given", "ended"];

export function contractDeleteBlockers(f: ContractDeleteFacts): DeleteBlocker[] {
  const out: DeleteBlocker[] = [];
  if (!DELETABLE_STATUSES.includes(f.status)) out.push("status");
  if (f.payments > 0) out.push("payments");
  if (f.collectionReceipts > 0) out.push("receipts");
  if (f.allocations > 0) out.push("allocations");
  if (f.adjustments > 0) out.push("adjustments");
  if (f.discounts > 0) out.push("discounts");
  if (f.manualCharges > 0) out.push("manualCharges");
  if (f.securityDepositFils > 0 || f.depositStatus !== "none") out.push("deposit");
  if (f.legalCases > 0) out.push("legal");
  if (f.renewals > 0) out.push("renewal");
  if (f.clearances > 0) out.push("clearance");
  return out;
}

export function canDeleteContract(f: ContractDeleteFacts): boolean {
  return contractDeleteBlockers(f).length === 0;
}

export const AUTO_CHARGE_KINDS = ["rent", "free", "electricity_fixed"] as const;
