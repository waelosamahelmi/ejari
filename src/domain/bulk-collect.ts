/** Review of a combined collection: several prepared receipts paid together (one cheque, one date). */
export interface BulkReceiptInput {
  id: string;
  status: string;
  amountFils: number;
  tenantName: string;
  unitLabels: string;
  documentNo: string;
  periods: string[];
}

export interface BulkReview {
  /** Receipts that can be collected now (status prepared). */
  collectable: BulkReceiptInput[];
  /** Selected receipts that cannot be collected (already collected or void). Never silently dropped. */
  skipped: BulkReceiptInput[];
  totalFils: number;
  tenantNames: string[];
  mixedTenants: boolean;
}

export function reviewBulkCollection(receipts: readonly BulkReceiptInput[]): BulkReview {
  const collectable = receipts.filter((r) => r.status === "prepared" && r.amountFils > 0);
  const skipped = receipts.filter((r) => !(r.status === "prepared" && r.amountFils > 0));
  const tenantNames = [...new Set(collectable.map((r) => r.tenantName.trim()))];
  return {
    collectable,
    skipped,
    totalFils: collectable.reduce((s, r) => s + r.amountFils, 0),
    tenantNames,
    mixedTenants: tenantNames.length > 1,
  };
}
