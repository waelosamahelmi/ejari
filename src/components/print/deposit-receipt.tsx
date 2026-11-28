import { PoweredBy } from "@/components/print/letterhead";
import { getTranslations } from "next-intl/server";
import type React from "react";
import { formatDate } from "@/domain/dates";
import { fullPropertyAddress } from "@/domain/property-address";
import { fromFils, splitDinarFils } from "@/domain/money";
import { tafqeetKWD, wordsEN } from "@/domain/tafqeet";
import type { UnitType } from "@/domain/types";

export interface DepositReceiptData {
  amount_fils: number;
  /** Null for a draft contract, which has no number yet. */
  contractNo: string | null;
  /** True while the contract is still a draft (not approved): the form says so. */
  draft?: boolean;
  contractDate: string;
  tenantName: string;
  ownerName?: string | null;
  property: {
    name: string;
    governorate: string | null;
    area: string | null;
    block: string | null;
    street: string | null;
    avenue: string | null;
    house_or_plot: string | null;
    paci_no: string | null;
  };
  units: { label: string; type_label?: string | null; type: UnitType }[];
}

/**
 * Standalone security-deposit receipt, A5. Same bilingual layout as the rent receipt, but it is a
 * print-only document built from the contract's deposit amount: it records nothing, takes no
 * receipt number and does not change the deposit status. The date is left to be written by hand.
 */
export async function DepositReceiptDocument({
  data,
  poweredBy,
}: {
  data: DepositReceiptData;
  poweredBy: boolean;
}) {
  const tUnitAr = await getTranslations({ locale: "ar", namespace: "enums.unitType" });
  const { dinars, fils } = splitDinarFils(data.amount_fils);
  const units = data.units.map((u) => `${u.type_label || tUnitAr(u.type)} ${u.label}`).join("، ");
  const row = (ar: string, en: string, value: React.ReactNode) => (
    <tr>
      <th className="w-[22%] text-start font-semibold">
        {ar}
        <span className="block text-[8pt] font-normal text-neutral-600" dir="ltr">
          {en}
        </span>
      </th>
      <td>{value}</td>
    </tr>
  );
  return (
    <div className="print-page" style={{ minHeight: "148mm" }} dir="rtl">
      {data.draft && (
        <p className="mb-2 text-center text-[10pt] font-bold">
          العقد مسودة وغير معتمد بعد / The contract is a draft and not yet approved
        </p>
      )}
      <header className="mb-2 border-b border-black pb-2 text-center">
        <h2 className="text-[18pt] leading-tight font-bold">
          {data.ownerName || data.property.name}
        </h2>
        <p className="text-[10pt] leading-5">
          {data.property.name} · {fullPropertyAddress(data.property, "ar")}
        </p>
      </header>
      <div className="mb-2 grid grid-cols-[1fr_auto_1fr] items-center gap-3">
        <div className="num text-[9pt] leading-5">
          <div>
            رقم الإيصال / Receipt No.:{" "}
            <span className="inline-block w-24 border-b border-dotted border-black align-bottom" />
          </div>
          {data.contractNo && (
            <div>
              مرجع العقد / Contract ref.:{" "}
              <strong dir="ltr" className="inline-block">
                {data.contractNo}
              </strong>
            </div>
          )}
          <div>
            التاريخ / Date:{" "}
            <span className="inline-block w-24 border-b border-dotted border-black align-bottom" />
          </div>
        </div>
        <h1 className="text-center leading-tight font-bold">
          <span className="block text-[17pt]">إيصال استلام تأمين</span>
          <span className="block text-[12pt] tracking-wide" dir="ltr">
            SECURITY DEPOSIT RECEIPT
          </span>
        </h1>
        <table className="print-table num ms-auto w-40 text-center text-[11pt]">
          <thead>
            <tr>
              <th>فلس / Fils</th>
              <th>دينار / KWD</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td className="font-bold">{String(fils).padStart(3, "0")}</td>
              <td className="font-bold">{dinars.toLocaleString("en")}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <table className="print-table w-full text-[10.5pt] leading-5">
        <tbody>
          {row("وصلنا من السيد / السادة", "Received from", <strong>{data.tenantName}</strong>)}
          {row(
            "مبلغًا وقدره",
            "The sum of",
            <>
              <strong>{tafqeetKWD(data.amount_fils)}</strong>
              <span className="block text-[10pt]" dir="ltr">
                {wordsEN(data.amount_fils)} ({fromFils(data.amount_fils)} KWD)
              </span>
            </>,
          )}
          {row(
            "ذلك عن",
            "Being",
            <>
              مبلغ تأمين عن {units} — {data.property.name}
              <span className="block text-[10pt]" dir="ltr">
                Security deposit for the rented premises
              </span>
              <span className="block text-[10pt]">
                بموجب عقد الإيجار بتاريخ{" "}
                <span className="num">{formatDate(data.contractDate)}</span>
              </span>
            </>,
          )}
        </tbody>
      </table>
      <p className="mt-2 text-center text-[8pt] leading-4">
        نموذج معدّ للتوقيع: لا يثبت استلام المبلغ إلا بعد الدفع الفعلي وتوقيع المستلم.
        <span className="block" dir="ltr">
          Form prepared for signature: it confirms receipt only once the amount has actually been
          paid and the receiver has signed.
        </span>
      </p>
      <div className="mt-4 flex justify-between text-[10.5pt]">
        <div>
          توقيع الدافع / Payer&apos;s signature:{" "}
          <span className="inline-block w-40 border-b border-dotted border-black" />
        </div>
        <div>
          توقيع المستلم / Receiver&apos;s signature:{" "}
          <span className="inline-block w-44 border-b border-dotted border-black" />
        </div>
      </div>
      <PoweredBy show={poweredBy} />
    </div>
  );
}
