"use client";
import { useMemo, useState } from "react";
import { useLocale } from "next-intl";
import { useRouter } from "@/i18n/navigation";
import { LargeTitleHeader } from "@/components/shell/large-title-header";
import { Button } from "@/components/ui/button";
import { MonthPicker } from "@/components/ui/month-picker";
import { Select, Input, Field } from "@/components/ui/input";
import { Sheet } from "@/components/ui/sheet";
import { Card } from "@/components/ui/card";
import { PaymentSheet } from "@/components/domain/payments/payment-sheet";
import {
  collectPreparedReceipts,
  prepareReceipts,
  voidPreparedReceipt,
} from "@/server/actions/collection-receipts";
import { reviewBulkCollection } from "@/domain/bulk-collect";
import { todayKuwait } from "@/domain/dates";
import { PAYMENT_METHODS, type PaymentMethod } from "@/domain/types";
import { useAction } from "@/hooks/use-action";
import { fromFils } from "@/domain/money";
import type { Database } from "@/lib/supabase/types";
type Receipt = Database["public"]["Tables"]["collection_receipts"]["Row"] & { printCount: number };
type Snap = {
  ownerName: string;
  tenantName: string;
  propertyName: string;
  unitLabels: string;
  periods: string[];
};
export function ReceiptPreparation({
  period,
  property,
  candidates,
  properties,
  receipts,
}: {
  period: string;
  property: string;
  candidates: {
    id: string;
    propertyId: string;
    propertyName: string;
    tenant: string;
    units: string;
    amountFils: number;
  }[];
  properties: { id: string; name: string }[];
  receipts: Receipt[];
}) {
  const locale = useLocale();
  const ar = locale === "ar";
  const txt = (a: string, e: string) => (ar ? a : e);
  const router = useRouter();
  const { exec, pending } = useAction();
  const [chosen, setChosen] = useState<string[]>([]);
  const [printed, setPrinted] = useState<string[]>([]);
  const [collect, setCollect] = useState<string | null>(null);
  const [voidId, setVoidId] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [bulkSel, setBulkSel] = useState<string[]>([]);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkDate, setBulkDate] = useState(todayKuwait());
  const [bulkMethod, setBulkMethod] = useState<PaymentMethod>("cheque");
  const [bulkRef, setBulkRef] = useState("");
  const [bulkNotes, setBulkNotes] = useState("");
  const [bulkOk, setBulkOk] = useState(false);
  const [bulkMsg, setBulkMsg] = useState<string | null>(null);
  const [showVoid, setShowVoid] = useState(false);
  const allRows = receipts.filter((r) => property === "all" || r.property_id === property);
  const voidCount = allRows.filter((r) => r.status === "void").length;
  // Voided slips are neither owed nor collected; they are tucked away so a re-issued slip does not
  // look like the same tenant listed twice. They stay one tap away.
  const rows = allRows.filter((r) => showVoid || r.status !== "void");
  const bulkReview = reviewBulkCollection(
    bulkSel.flatMap((id) => {
      const r = receipts.find((x) => x.id === id);
      if (!r) return [];
      const s = r.snapshot as Snap;
      return [
        {
          id: r.id,
          status: r.status,
          amountFils: r.amount_fils,
          tenantName: s.tenantName,
          unitLabels: s.unitLabels,
          documentNo: r.document_no,
          periods: s.periods,
        },
      ];
    }),
  );
  const available = candidates.filter(
    (c) =>
      (property === "all" || c.propertyId === property) &&
      !receipts.some((r) => r.contract_id === c.id && r.status !== "void"),
  );
  const selected = receipts.find((r) => r.id === collect);
  const prepared = useMemo(
    () =>
      selected
        ? {
            id: selected.id,
            documentNo: selected.document_no,
            amountFils: selected.amount_fils,
            periods: (selected.snapshot as Snap).periods,
          }
        : null,
    [selected],
  );
  const nav = (p: string, v: string) => {
    const q = new URLSearchParams({ period, property, [p]: v });
    router.push(`/collections/receipts?${q}`);
    setChosen([]);
    setPrinted([]);
  };
  const href = (ids: string[]) => `/print/collection-receipts?ids=${ids.join(",")}&lang=${locale}`;
  return (
    <>
      <LargeTitleHeader
        title={txt("تجهيز وصولات التحصيل", "Prepare collection receipts")}
        back={{ href: "/collections", label: txt("التحصيل", "Collections") }}
        subtitle={txt(
          "التجهيز والطباعة لا يسجلان دفعة. المبلغ يشمل غير المسدد حتى الشهر المختار.",
          "Preparing/printing records no payment. Amounts include unpaid charges through the chosen month.",
        )}
      />
      <div className="mb-5 flex flex-wrap gap-3">
        <MonthPicker value={period} onChange={(v) => nav("period", v)} />
        <Select
          aria-label={txt("العقار", "Property")}
          value={property}
          onChange={(e) => nav("property", e.target.value)}
        >
          <option value="all">{txt("كل العقارات", "All properties")}</option>
          {properties.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </Select>
      </div>
      <Card className="mb-6 p-4">
        <h2 className="mb-3 text-lg font-semibold">{txt("العقود المتاحة", "Available leases")}</h2>
        <Button variant="secondary" onClick={() => setChosen(available.map((c) => c.id))}>
          {txt("اختيار الكل", "Select all")}
        </Button>
        <div className="my-3 max-h-80 overflow-y-auto">
          {available.map((c) => (
            <label key={c.id} className="flex items-center gap-3 border-b py-3">
              <input
                type="checkbox"
                checked={chosen.includes(c.id)}
                onChange={(e) =>
                  setChosen((v) =>
                    e.target.checked ? [...v, c.id] : v.filter((id) => id !== c.id),
                  )
                }
              />
              <span>
                {c.propertyName} · {c.units} · {c.tenant} · {fromFils(c.amountFils)}
              </span>
            </label>
          ))}
        </div>
        <Button
          disabled={!chosen.length || chosen.length > 100}
          loading={pending}
          onClick={() =>
            exec(() => prepareReceipts(chosen, period), {
              onSuccess: () => {
                setChosen([]);
                router.refresh();
              },
            })
          }
        >
          {txt("تجهيز الوصلات المختارة", "Prepare selected receipts")}
        </Button>
        <p className="text-label-2 mt-2 text-sm">
          {txt(
            "حتى 100 وصل في كل دفعة تجهيز وطباعة.",
            "Up to 100 receipts per preparation/print batch.",
          )}
        </p>
      </Card>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Button
          variant="secondary"
          disabled={!rows.some((r) => r.status === "prepared")}
          onClick={() =>
            setBulkSel(rows.filter((r) => r.status === "prepared").map((r) => r.id))
          }
        >
          {txt("تحديد كل المنتظر تحصيله", "Select all awaiting collection")}
        </Button>
        <Button
          disabled={!bulkSel.length || bulkSel.length > 50}
          onClick={() => {
            setBulkOk(false);
            setBulkMsg(null);
            setBulkOpen(true);
          }}
        >
          {txt("تحصيل مجمع للمحدد", "Combined collection for selected")}
          {bulkSel.length ? ` (${bulkSel.length})` : ""}
        </Button>
        {voidCount > 0 && (
          <Button variant="secondary" onClick={() => setShowVoid((v) => !v)}>
            {showVoid
              ? txt("إخفاء الوصولات الملغاة", "Hide voided receipts")
              : txt(`إظهار الوصولات الملغاة (${voidCount})`, `Show voided receipts (${voidCount})`)}
          </Button>
        )}
      </div>
      <div className="mb-4 flex flex-wrap gap-2">
        <Button
          disabled={!printed.length || printed.length > 100}
          onClick={() => window.open(href(printed), "_blank", "noopener")}
        >
          {txt("طباعة المختار", "Print selected")}
        </Button>
        <Button
          variant="secondary"
          disabled={!rows.filter((r) => r.status !== "void").length}
          onClick={() =>
            window.open(
              href(
                rows
                  .filter((r) => r.status !== "void")
                  .slice(0, 100)
                  .map((r) => r.id),
              ),
              "_blank",
              "noopener",
            )
          }
        >
          {txt("طباعة الكل (حتى 100)", "Print all (up to 100)")}
        </Button>
      </div>
      <div className="space-y-3">
        {rows.map((r) => {
          const s = r.snapshot as Snap;
          return (
            <Card key={r.id} className="flex flex-wrap items-center gap-4 p-4">
              {r.status === "prepared" && (
                <input
                  aria-label={txt("تحديد للتحصيل المجمع ", "Select for combined collection ") + r.document_no}
                  title={txt("تحصيل مجمع", "Combined collection")}
                  type="checkbox"
                  checked={bulkSel.includes(r.id)}
                  onChange={(e) =>
                    setBulkSel((v) =>
                      e.target.checked ? [...v, r.id] : v.filter((id) => id !== r.id),
                    )
                  }
                />
              )}
              <input
                aria-label={txt("اختيار الوصل ", "Select receipt ") + r.document_no}
                type="checkbox"
                disabled={r.status === "void"}
                checked={printed.includes(r.id)}
                onChange={(e) =>
                  setPrinted((v) =>
                    e.target.checked ? [...v, r.id] : v.filter((id) => id !== r.id),
                  )
                }
              />
              <div className="min-w-0 flex-1">
                <strong>
                  <bdi>{r.document_no}</bdi> · {s.ownerName}
                </strong>
                <p>
                  {s.propertyName} · {s.unitLabels} · {s.tenantName}
                </p>
                <p className="text-sm">
                  {fromFils(r.amount_fils)} ·{" "}
                  {r.status === "prepared"
                    ? txt("بانتظار التحصيل", "Awaiting collection")
                    : r.status === "collected"
                      ? txt("تم التحصيل", "Collected")
                      : txt("ملغى", "Void")}{" "}
                  · {txt("طلبات الطباعة: ", "Print requests: ") + r.printCount}
                </p>
              </div>
              {r.status === "prepared" && (
                <>
                  <Button onClick={() => setCollect(r.id)}>
                    {txt("تم التحصيل — سجّل الدفعة", "Collect — record payment")}
                  </Button>
                  <Button
                    variant="secondary"
                    onClick={() => {
                      setReason("");
                      setVoidId(r.id);
                    }}
                  >
                    {txt("إلغاء الوصل", "Void receipt")}
                  </Button>
                </>
              )}
              {r.payment_id && (
                <a className="text-link" href={`/${locale}/payments/${r.payment_id}`}>
                  {txt("الدفعة", "Payment")}
                </a>
              )}
            </Card>
          );
        })}
      </div>
      <PaymentSheet
        open={!!selected}
        onOpenChange={(o) => !o && setCollect(null)}
        contractId={selected?.contract_id ?? null}
        preparedReceipt={prepared}
      />
      <Sheet
        open={bulkOpen}
        onOpenChange={setBulkOpen}
        title={txt("مراجعة التحصيل المجمع", "Review combined collection")}
        footer={
          <Button
            disabled={
              !bulkOk ||
              !bulkReview.collectable.length ||
              bulkReview.skipped.length > 0 ||
              (bulkMethod === "cheque" && !bulkRef.trim())
            }
            loading={pending}
            onClick={() =>
              exec(
                () =>
                  collectPreparedReceipts({
                    receiptIds: bulkReview.collectable.map((r) => r.id),
                    method: bulkMethod,
                    receivedAt: bulkDate,
                    reference: bulkRef.trim() || null,
                    notes: bulkNotes.trim() || null,
                  }),
                {
                  onSuccess: (res) => {
                    const failed = res.filter((x) => !x.ok);
                    router.refresh();
                    if (failed.length === 0) {
                      setBulkOpen(false);
                      setBulkSel([]);
                    } else {
                      setBulkSel(failed.map((x) => x.id));
                      setBulkMsg(
                        txt(
                          `تم تحصيل ${res.length - failed.length} من ${res.length}. لم يتم: ${failed.map((x) => x.documentNo).join("، ")}. راجع الوصولات قبل المحاولة مرة أخرى.`,
                          `Collected ${res.length - failed.length} of ${res.length}. Not collected: ${failed.map((x) => x.documentNo).join(", ")}. Check the receipts before retrying.`,
                        ),
                      );
                    }
                  },
                },
              )
            }
          >
            {txt("تأكيد وتسجيل التحصيل", "Confirm and record collection")}
          </Button>
        }
      >
        <div className="space-y-4">
          <p className="text-label-2 text-sm">
            {txt(
              "يسجل دفعة مستقلة لكل وصل بنفس الطريقة المعتادة للتحصيل الفردي (نفس الصلاحيات والسجل). المبلغ هو مبلغ كل وصل كما هو.",
              "Records one payment per receipt, the same way as a single collection (same permissions and audit trail). Each receipt is collected at its own amount.",
            )}
          </p>
          {bulkReview.mixedTenants && (
            <p className="text-red-text text-sm font-semibold">
              {txt(
                `تنبيه: المحدد يشمل أكثر من مستأجر (${bulkReview.tenantNames.join("، ")}). تأكد أنها دفعة واحدة.`,
                `Warning: the selection includes more than one tenant (${bulkReview.tenantNames.join(", ")}). Make sure this is one payment.`,
              )}
            </p>
          )}
          {bulkReview.skipped.length > 0 && (
            <p className="text-red-text text-sm font-semibold">
              {txt(
                "بعض الوصولات المحددة لم تعد بانتظار التحصيل. أغلق وأعد التحديد.",
                "Some selected receipts are no longer awaiting collection. Close and reselect.",
              )}
            </p>
          )}
          <table className="w-full text-sm">
            <tbody>
              {bulkReview.collectable.map((r) => (
                <tr key={r.id} className="border-b">
                  <td className="py-2">
                    <bdi>{r.documentNo}</bdi>
                  </td>
                  <td className="py-2">{r.unitLabels}</td>
                  <td className="py-2">{r.tenantName}</td>
                  <td className="py-2 text-end">{fromFils(r.amountFils)}</td>
                </tr>
              ))}
              <tr>
                <td colSpan={3} className="py-2 font-semibold">
                  {txt("الإجمالي", "Total")} ({bulkReview.collectable.length})
                </td>
                <td className="py-2 text-end font-semibold">{fromFils(bulkReview.totalFils)}</td>
              </tr>
            </tbody>
          </table>
          <Field label={txt("تاريخ التحصيل", "Collection date")} htmlFor="bulk-date">
            <Input
              id="bulk-date"
              type="date"
              value={bulkDate}
              onChange={(e) => e.target.value && setBulkDate(e.target.value)}
            />
          </Field>
          <Field label={txt("طريقة الدفع", "Payment method")} htmlFor="bulk-method">
            <Select
              id="bulk-method"
              value={bulkMethod}
              onChange={(e) => setBulkMethod(e.target.value as PaymentMethod)}
            >
              {PAYMENT_METHODS.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </Select>
          </Field>
          <Field
            label={
              bulkMethod === "cheque"
                ? txt("رقم الشيك (مطلوب)", "Cheque number (required)")
                : txt("المرجع (اختياري)", "Reference (optional)")
            }
            htmlFor="bulk-ref"
          >
            <Input id="bulk-ref" value={bulkRef} onChange={(e) => setBulkRef(e.target.value)} />
          </Field>
          <Field label={txt("ملاحظات (اختياري)", "Notes (optional)")} htmlFor="bulk-notes">
            <Input id="bulk-notes" value={bulkNotes} onChange={(e) => setBulkNotes(e.target.value)} />
          </Field>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" checked={bulkOk} onChange={(e) => setBulkOk(e.target.checked)} />
            <span>
              {txt(
                `أؤكد تسجيل ${bulkReview.collectable.length} دفعة بإجمالي ${fromFils(bulkReview.totalFils)} د.ك`,
                `I confirm recording ${bulkReview.collectable.length} payments totalling ${fromFils(bulkReview.totalFils)} KWD`,
              )}
            </span>
          </label>
          {bulkMsg && <p className="text-red-text text-sm font-semibold">{bulkMsg}</p>}
        </div>
      </Sheet>
      <Sheet
        open={!!voidId}
        onOpenChange={(o) => !o && setVoidId(null)}
        title={txt("إلغاء وصل غير محصل", "Void uncollected receipt")}
        footer={
          <Button
            disabled={!reason.trim()}
            loading={pending}
            onClick={() =>
              voidId &&
              exec(() => voidPreparedReceipt(voidId, reason), {
                onSuccess: () => {
                  setVoidId(null);
                  router.refresh();
                },
              })
            }
          >
            {txt("تأكيد الإلغاء", "Confirm void")}
          </Button>
        }
      >
        <Field label={txt("السبب", "Reason")} htmlFor="void-receipt-reason">
          <Input
            id="void-receipt-reason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </Field>
      </Sheet>
    </>
  );
}
