import type React from "react";
import { fromFils, splitDinarFils } from "@/domain/money";
import { formatDate, formatPeriod, periodStart } from "@/domain/dates";
import { tafqeetKWD, wordsEN } from "@/domain/tafqeet";
import type { SlipBreakdown } from "@/domain/slip-breakdown";

/**
 * Prepared collection slip (A5 / half A4). Fixed bilingual (Arabic + English) document labels,
 * landlord name centered at the top. A prepared slip is NOT proof of payment: the status banner,
 * and the blank collection date / method / collector / signature fields, stay exactly as before.
 */
export function CollectionReceipt({
  number,
  amount,
  snapshot,
  status,
  breakdown,
}: {
  number: string;
  amount: number;
  snapshot: {
    ownerName: string;
    tenantName: string;
    propertyName: string;
    unitLabels: string;
    periods: string[];
  };
  status: string;
  /** Rent, discount, paid and due behind the amount; omitted when it cannot be shown consistently. */
  breakdown?: SlipBreakdown | null;
  lang?: "ar" | "en";
}) {
  const row = (ar: string, en: string, value: React.ReactNode) => (
    <tr>
      <th className="w-[24%] text-start font-semibold">
        {ar}
        <span className="block text-[8pt] font-normal text-neutral-600" dir="ltr">
          {en}
        </span>
      </th>
      <td>{value}</td>
    </tr>
  );
  const dots = "………………………";
  const { dinars, fils } = splitDinarFils(amount);
  // The receipt date is the due date (first day of the first month it covers). The actual
  // collection date is recorded in the system, not on the prepared slip.
  const firstPeriod = [...snapshot.periods].sort()[0];
  const dueDate = firstPeriod ? formatDate(periodStart(firstPeriod)) : "";
  return (
    <article className="prepared-receipt" dir="rtl">
      <header className="mb-2 border-b border-black pb-2 text-center">
        <h2 className="text-[17pt] leading-tight font-bold">{snapshot.ownerName}</h2>
        <p className="text-[10pt]">
          {snapshot.propertyName} · {snapshot.unitLabels}
        </p>
      </header>
      <div className="mb-2 grid grid-cols-[1fr_auto_1fr] items-center gap-3">
        <div className="num text-[10pt] leading-6">
          <div>
            رقم الإيصال / No.:{" "}
            <strong dir="ltr" className="inline-block">
              {number}
            </strong>
          </div>
          <div>
            التاريخ / Date: <span className="num">{dueDate}</span>
          </div>
        </div>
        <h1 className="text-center leading-tight font-bold">
          <span className="block text-[16pt]">إيصال إيجار</span>
          <span className="block text-[11pt] tracking-wide" dir="ltr">
            RENTAL RECEIPT
          </span>
        </h1>
        <table className="print-table num ms-auto w-40 text-center text-[11pt]">
          <thead>
            <tr>
              <th>دينار / KWD</th>
              <th>فلس / Fils</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td className="font-bold">{dinars.toLocaleString("en")}</td>
              <td className="font-bold">{String(fils).padStart(3, "0")}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p className="mb-2 text-center text-[9pt] font-semibold">
        {status === "prepared" ? (
          <>
            مجهز للتحصيل — لا يُثبت السداد إلا بعد توقيع المستلم وتسجيل التحصيل.
            <span className="block" dir="ltr">
              Prepared for collection. Not proof of payment until signed by the collector and the
              collection is recorded.
            </span>
          </>
        ) : status === "void" ? (
          <>ملغى — غير صالح للتحصيل / VOID — not valid for collection</>
        ) : (
          <>تم تسجيل التحصيل / Collection recorded</>
        )}
      </p>
      <table className="print-table w-full text-[10.5pt] leading-5">
        <tbody>
          {row("وصلنا من السيد / السادة", "Received from", <strong>{snapshot.tenantName}</strong>)}
          {row(
            "مبلغًا وقدره",
            "The sum of",
            <>
              <strong>{tafqeetKWD(amount)}</strong>
              <span className="block text-[9.5pt]" dir="ltr">
                {wordsEN(amount)} ({fromFils(amount)} KWD)
              </span>
            </>,
          )}
          {row("طريقة السداد", "Payment method", dots)}
          {row(
            "ذلك عن إيجار",
            "Rent for",
            <>
              {snapshot.unitLabels} — {snapshot.propertyName}
              <span className="block text-[9.5pt]">
                {snapshot.periods.map((p) => formatPeriod(p, "ar")).join("، ")}
              </span>
              <span className="block text-[9.5pt]" dir="ltr">
                {snapshot.periods.map((p) => formatPeriod(p, "en")).join(", ")}
              </span>
            </>,
          )}
          {breakdown &&
            row(
              "تفصيل المبلغ",
              "Breakdown",
              <span className="num block text-[9.5pt] leading-5">
                <span className="block">
                  الإيجار والرسوم / Charges: <strong>{fromFils(breakdown.chargesFils)}</strong>
                  {breakdown.discountFils > 0 && (
                    <>
                      {" · "}الخصم / Discount: <strong>{fromFils(breakdown.discountFils)}</strong>
                    </>
                  )}
                  {breakdown.otherAdjustmentsFils > 0 && (
                    <>
                      {" · "}تسويات / Adjustments:{" "}
                      <strong>{fromFils(breakdown.otherAdjustmentsFils)}</strong>
                    </>
                  )}
                  {breakdown.paidFils > 0 && (
                    <>
                      {" · "}المسدد / Paid: <strong>{fromFils(breakdown.paidFils)}</strong>
                    </>
                  )}
                </span>
                <span className="block">
                  المطلوب / Amount due: <strong>{fromFils(breakdown.dueFils)} KWD</strong>
                </span>
              </span>,
            )}
        </tbody>
      </table>
      <div className="mt-4 flex justify-between text-[10.5pt]">
        <div>اسم المستلم / Collector: {dots}</div>
        <div>توقيع المستلم / Receiver&apos;s signature: {dots}</div>
      </div>
    </article>
  );
}
