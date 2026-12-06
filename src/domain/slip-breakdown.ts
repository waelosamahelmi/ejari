import type { Fils } from "./money";

export interface SlipChargeRow {
  id: string;
  amountFils: number;
  allocatedFils: number;
  adjustedFils: number;
  outstandingFils: number;
}
export interface SlipAdjustmentRow {
  chargeId: string | null;
  kind: string;
  amountFils: number;
}
export interface SlipBreakdown {
  /** Gross charges (rent and any other charge) for the periods on the slip. */
  chargesFils: Fils;
  /** Discounts applied to those charges. */
  discountFils: Fils;
  /** Write-offs and corrections applied to those charges (not discounts). */
  otherAdjustmentsFils: Fils;
  /** Already paid against those charges. */
  paidFils: Fils;
  /** What is still due on them. */
  dueFils: Fils;
}

/**
 * Explains a prepared slip's amount: charges − discount − other adjustments − paid = due.
 * Returns null when the current due amount no longer matches the slip amount (the books changed
 * since the slip was prepared), so the slip never shows a breakdown that contradicts its total.
 */
export function slipBreakdown(
  charges: SlipChargeRow[],
  adjustments: SlipAdjustmentRow[],
  slipAmountFils: Fils,
): SlipBreakdown | null {
  const ids = new Set(charges.map((c) => c.id));
  const mine = adjustments.filter((a) => a.chargeId !== null && ids.has(a.chargeId));
  const discountFils = mine
    .filter((a) => a.kind === "discount")
    .reduce((s, a) => s + a.amountFils, 0);
  const adjustedFils = charges.reduce((s, c) => s + c.adjustedFils, 0);
  const chargesFils = charges.reduce((s, c) => s + c.amountFils, 0);
  const paidFils = charges.reduce((s, c) => s + c.allocatedFils, 0);
  const dueFils = charges.reduce((s, c) => s + c.outstandingFils, 0);
  if (dueFils !== slipAmountFils) return null;
  // Charges that are over-covered report 0 due, so the identity only holds without surplus.
  if (chargesFils - adjustedFils - paidFils !== dueFils) return null;
  if (adjustedFils < discountFils) return null;
  return {
    chargesFils,
    discountFils,
    otherAdjustmentsFils: adjustedFils - discountFils,
    paidFils,
    dueFils,
  };
}
