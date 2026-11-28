import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { supabaseServer } from "@/lib/supabase/server";
import { requirePrintContext } from "@/server/print";
import {
  ReceiptSheets,
  layoutSwitcher,
  parseReceiptLayout,
} from "@/components/print/receipt-sheets";
import { DepositReceiptDocument } from "@/components/print/deposit-receipt";
import { PrintToolbar } from "@/components/print/print-toolbar";

export async function generateMetadata({
  searchParams,
}: {
  searchParams: Promise<{ lang?: string }>;
}) {
  const { lang } = await searchParams;
  const t = await getTranslations({
    locale: lang === "en" ? "en" : "ar",
    namespace: "documents.printTitles",
  });
  return { title: t("depositReceipt") };
}

/**
 * Security-deposit receipt for one contract (A5 / half A4). Read-only: it prints the deposit
 * amount already on the contract and writes nothing (no payment, number or status change).
 */
export default async function PrintDepositReceipt({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ lang?: string; auto?: string; layout?: string }>;
}) {
  const { id } = await params;
  const sp = await searchParams;
  const { ctx, lang } = await requirePrintContext(sp.lang);
  const db = await supabaseServer();
  const { data: c } = await db
    .from("contracts")
    .select(
      "contract_no, status, contract_date, security_deposit_fils, tenants(full_name), owners(full_name), properties(property_owners(share_pct, owners(full_name)), name, governorate, area, block, street, avenue, house_or_plot, paci_no), contract_units(units(label,type,type_label))",
    )
    .eq("org_id", ctx.orgId)
    .eq("id", id)
    .maybeSingle();
  if (!c || c.security_deposit_fils <= 0) notFound();
  const property = c.properties as unknown as {
    property_owners?: { share_pct: number; owners: { full_name: string } | null }[];
    name: string;
    governorate: string | null;
    area: string | null;
    block: string | null;
    street: string | null;
    avenue: string | null;
    house_or_plot: string | null;
    paci_no: string | null;
  };
  const tc = await getTranslations({ locale: lang, namespace: "common.actions" });
  const body = (
    <DepositReceiptDocument
      poweredBy={ctx.settings.poweredBy}
      data={{
        amount_fils: c.security_deposit_fils,
        contractNo: c.status === "draft" ? null : c.contract_no,
        draft: c.status === "draft",
        contractDate: c.contract_date,
        tenantName: (c.tenants as unknown as { full_name: string }).full_name,
        ownerName:
          (c.owners as unknown as { full_name: string } | null)?.full_name ??
          [...(property.property_owners ?? [])].sort((a, b) => b.share_pct - a.share_pct)[0]?.owners
            ?.full_name ??
          null,
        property,
        units: (
          c.contract_units as unknown as {
            units: {
              label: string;
              type: import("@/domain/types").UnitType;
              type_label: string | null;
            };
          }[]
        ).map((u) => u.units),
      }}
    />
  );
  const layout = parseReceiptLayout(sp.layout);
  return (
    <>
      <PrintToolbar
        auto={sp.auto === "1"}
        lang={lang}
        labels={{ print: tc("print"), close: tc("close") }}
      />
      <ReceiptSheets
        layout={layout}
        switcher={layoutSwitcher(`/print/deposit-receipt/${id}`, { lang: sp.lang }, layout, lang)}
        items={[{ key: id, node: body }]}
      />
    </>
  );
}
