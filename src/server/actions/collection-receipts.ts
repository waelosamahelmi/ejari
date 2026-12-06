"use server";
import { z } from "zod";
import { revalidatePath } from "next/cache";
import { requireActionContext } from "@/lib/auth";
import { supabaseServer } from "@/lib/supabase/server";
import { run } from "@/server/action";
import { getPaymentContext, recordPayment } from "./payments";
import { PAYMENT_METHODS } from "@/domain/types";
import { isoDate } from "@/lib/schemas/common";
export async function prepareReceipts(contractIds: string[], period: string) {
  return run(async () => {
    await requireActionContext("record_payment");
    const ids = z.array(z.string().uuid()).min(1).max(100).parse(contractIds);
    z.string()
      .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
      .parse(period);
    const db = await supabaseServer();
    const prepared: string[] = [];
    // Materialise the selected period only after authorising this contract through RLS.
    const ctx = await requireActionContext("record_payment");
    for (const id of [...new Set(ids)]) {
      const access = await getPaymentContext(id);
      if (!access.ok) throw Error(access.error);
      const { ensureChargesUntil } = await import("@/server/billing/ensure-charges");
      await ensureChargesUntil(ctx.orgId, period, ctx.settings, [id]);
      const r = await db.rpc("prepare_collection_receipt", { p_contract: id, p_period: period });
      if (r.error) throw r.error;
      prepared.push(r.data);
    }
    revalidatePath("/[locale]", "layout");
    return prepared;
  });
}
export async function voidPreparedReceipt(id: string, reason: string) {
  return run(async () => {
    await requireActionContext("record_payment");
    const db = await supabaseServer();
    const r = await db.rpc("void_collection_receipt", {
      p_id: z.string().uuid().parse(id),
      p_reason: z.string().trim().min(1).parse(reason),
    });
    if (r.error) throw r.error;
    revalidatePath("/[locale]", "layout");
  });
}
export async function recordPrint(
  kind: "payment" | "collection" | "voucher",
  ids: string[],
  job: string,
) {
  return run(async () => {
    await requireActionContext();
    const db = await supabaseServer();
    const r = await db.rpc("record_document_print", {
      p_kind: z.enum(["payment", "collection", "voucher"]).parse(kind),
      p_ids: z.array(z.string().uuid()).min(1).max(100).parse(ids),
      p_job: z.string().uuid().parse(job),
    });
    if (r.error) throw r.error;
  });
}

const bulkCollectSchema = z.object({
  receiptIds: z.array(z.string().uuid()).min(1).max(50),
  method: z.enum(PAYMENT_METHODS),
  receivedAt: isoDate,
  reference: z.string().trim().max(120).optional().nullable(),
  notes: z.string().trim().max(900).optional().nullable(),
});

/**
 * Combined collection: collects several PREPARED receipts in one action (one cheque / one date).
 * Each receipt goes through exactly the same path as a single collection (recordPayment with the
 * prepared receipt: same permission, same DB checks, same audit trail), so one payment per receipt
 * is recorded. All ids are checked up front; if any is not a prepared receipt nothing is recorded.
 * Per-receipt results are returned so a partial failure is visible.
 */
export async function collectPreparedReceipts(input: z.input<typeof bulkCollectSchema>) {
  return run(async () => {
    await requireActionContext("record_payment");
    const d = bulkCollectSchema.parse(input);
    const ids = [...new Set(d.receiptIds)];
    const db = await supabaseServer();
    const { data: rows, error } = await db
      .from("collection_receipts")
      .select("id,contract_id,status,document_no")
      .in("id", ids);
    if (error) throw error;
    if (!rows || rows.length !== ids.length || rows.some((r) => r.status !== "prepared"))
      throw Error("receipt_changed");
    if (d.method === "cheque" && !d.reference) throw Error("validation");
    const notes = [`تحصيل مجمع (${ids.length})`, d.notes].filter(Boolean).join(" · ");
    const results: { id: string; documentNo: string; ok: boolean; error?: string }[] = [];
    for (const r of rows) {
      const res = await recordPayment({
        contractId: r.contract_id,
        collectionReceiptId: r.id,
        amountFils: 1, // ignored for prepared receipts: the receipt amount is collected
        method: d.method,
        receivedAt: d.receivedAt,
        reference: d.reference ?? null,
        notes,
        allocation: { mode: "fifo" },
      });
      results.push({
        id: r.id,
        documentNo: r.document_no,
        ok: res.ok,
        error: res.ok ? undefined : res.error,
      });
    }
    revalidatePath("/[locale]", "layout");
    return results;
  });
}
