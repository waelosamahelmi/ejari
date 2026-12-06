import { fromFils } from "@/domain/money";

export interface DepositCancelInput {
  status: string;
  securityDepositFils: number;
  depositStatus: string;
}

/** A security deposit can be cancelled only while the contract is live and the deposit is still held. */
export function canCancelSecurityDeposit(c: DepositCancelInput): boolean {
  return (
    (c.status === "active" || c.status === "notice_given") &&
    c.securityDepositFils > 0 &&
    c.depositStatus === "held"
  );
}

/** One line appended to the contract notes so the cancelled amount and reason stay readable. */
export function depositCancelNote(amountFils: number, reason: string, date: string): string {
  return `[إلغاء تأمين / Deposit cancelled ${date}: ${fromFils(amountFils)} KWD. ${reason.trim()}]`;
}

export function appendNote(existing: string | null | undefined, line: string): string {
  return existing && existing.trim() ? `${existing.trim()}\n${line}` : line;
}
