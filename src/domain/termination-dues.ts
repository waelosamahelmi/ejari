/**
 * Opt-in cancellation of the terminated contract's unpaid current-month rent (a due charge),
 * so a re-created contract does not show a second row for the same month. Explicit, never automatic.
 */

export interface DueCharge {
  id: string;
  kind: string;
  period: string;
  amountFils: number;
  outstandingFils: number;
}

export class TerminationDueError extends Error {
  constructor(public code: "validation") {
    super(code);
  }
}

/**
 * Eligible: a rent charge of the current month that is still retained by the termination
 * (period <= move-out month) and completely unpaid (nothing allocated or adjusted).
 * Penalties, other kinds, other months and partly paid charges are never eligible.
 */
export function cancellableCurrentDues(
  charges: readonly DueCharge[],
  currentPeriod: string,
  moveOutPeriod: string,
): DueCharge[] {
  if (currentPeriod > moveOutPeriod) return [];
  return charges.filter(
    (c) =>
      c.kind === "rent" &&
      c.period === currentPeriod &&
      c.amountFils > 0 &&
      c.outstandingFils === c.amountFils,
  );
}

/** Every requested id must be eligible; anything else rejects the whole request. */
export function resolveTerminationDues(
  charges: readonly DueCharge[],
  currentPeriod: string,
  moveOutPeriod: string,
  requestedIds: readonly string[],
) {
  const ids = [...new Set(requestedIds)];
  const map = new Map(
    cancellableCurrentDues(charges, currentPeriod, moveOutPeriod).map((c) => [c.id, c]),
  );
  const found = ids.map((id) => map.get(id));
  if (found.some((c) => !c)) throw new TerminationDueError("validation");
  const list = found as DueCharge[];
  return {
    chargeIds: list.map((c) => c.id),
    totalFils: list.reduce((a, c) => a + c.amountFils, 0),
  };
}

export const terminationDueReason = (reason: string, moveOutDate: string) =>
  `فسخ العقد ${moveOutDate}: إلغاء مستحق الشهر الحالي. ${reason}`.slice(0, 500);
