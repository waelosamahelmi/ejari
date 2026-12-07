import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/types";
import {
  buildTemplateVars,
  renderContractChecked,
  type ContractTemplate,
  type RenderedContract,
  type TemplateVarsInput,
  type UnresolvedClauseRef,
  type StaleEdit,
  type ClauseOverrides,
} from "@/domain/templates";
import type { ContractType, UnitType } from "@/domain/types";
import { contractFileName } from "@/domain/contract-file-name";
import { restoreContractPresentation } from "@/domain/contract-presentation";

type DB = SupabaseClient<Database>;

export interface LoadedTemplate extends ContractTemplate {
  id: string;
  version: number;
}

/** Loads a template by id, or the org default for the type, falling back to the system template. */
export async function loadTemplate(
  db: DB,
  type: ContractType,
  templateId?: string | null,
): Promise<LoadedTemplate> {
  let q = db
    .from("contract_templates")
    .select(
      "id, type, name, version, preamble, closing, org_id, is_default, active, template_clauses(key, position, body, condition, default_condition, optional, default_enabled)",
    );
  if (templateId) q = q.eq("id", templateId);
  else q = q.eq("type", type).eq("active", true).eq("is_default", true);
  const { data, error } = await q;
  if (error) throw error;
  const rows = data ?? [];
  const t = templateId
    ? rows[0]
    : (rows.find((r) => r.org_id !== null) ?? rows.find((r) => r.org_id === null));
  if (!t) throw new Error(`No template for ${type}`);
  return {
    id: t.id,
    version: t.version,
    type: t.type,
    name: t.name,
    preamble: t.preamble,
    closing: t.closing,
    clauses: (t.template_clauses ?? [])
      .map((c) => ({
        key: c.key,
        position: c.position,
        body: c.body,
        condition: c.condition,
        defaultCondition: c.default_condition,
        optional: c.optional,
        defaultEnabled: c.default_enabled,
      }))
      .sort((a, b) => a.position - b.position),
  };
}

export interface ContractPartyData {
  owner: { name: string; civilId: string | null; phones: string[] };
  tenant: {
    name: string;
    civilId: string | null;
    phones: string[];
    licenceNo: string | null;
    signatoryName: string | null;
    signatoryCivilId: string | null;
  };
  coTenants: { name: string; civilId: string | null }[];
  property: {
    area: string | null;
    block: string | null;
    street: string | null;
    avenue: string | null;
    houseOrPlot: string | null;
    paciNo: string | null;
    propertyType: string;
  };
  units: { label: string; type: UnitType; typeLabel?: string | null; paciNo: string | null }[];
}

export async function loadParties(
  db: DB,
  input: {
    ownerId?: string | null;
    tenantId: string;
    propertyId: string;
    unitIds: string[];
    coTenantIds?: string[];
  },
): Promise<ContractPartyData> {
  const [{ data: tenant }, { data: property }, { data: units }] = await Promise.all([
    db
      .from("tenants")
      .select("full_name, civil_id, phones, licence_no, signatory_name, signatory_civil_id")
      .eq("id", input.tenantId)
      .single(),
    db
      .from("properties")
      .select(
        "area, block, street, avenue, house_or_plot, paci_no, property_type, property_owners(owner_id, share_pct)",
      )
      .eq("id", input.propertyId)
      .single(),
    db
      .from("units")
      .select("id, label, type, type_label, paci_no, sort_order")
      .in("id", input.unitIds),
  ]);
  const ownerId =
    input.ownerId ??
    [...(property?.property_owners ?? [])].sort(
      (a, b) => Number(b.share_pct) - Number(a.share_pct),
    )[0]?.owner_id;
  const { data: owner } = ownerId
    ? await db.from("owners").select("full_name, civil_id, phones").eq("id", ownerId).single()
    : { data: null };
  const { data: coTenants } = input.coTenantIds?.length
    ? await db.from("tenants").select("full_name, civil_id").in("id", input.coTenantIds)
    : { data: [] };
  const ordered = [...(units ?? [])].sort((a, b) => a.sort_order - b.sort_order);
  return {
    owner: {
      name: owner?.full_name ?? "",
      civilId: owner?.civil_id ?? null,
      phones: owner?.phones ?? [],
    },
    tenant: {
      licenceNo: tenant?.licence_no ?? null,
      signatoryName: tenant?.signatory_name ?? null,
      signatoryCivilId: tenant?.signatory_civil_id ?? null,
      name: tenant?.full_name ?? "",
      civilId: tenant?.civil_id ?? null,
      phones: tenant?.phones ?? [],
    },
    coTenants: (coTenants ?? []).map((t) => ({ name: t.full_name, civilId: t.civil_id })),
    property: {
      area: property?.area ?? null,
      block: property?.block ?? null,
      street: property?.street ?? null,
      avenue: property?.avenue ?? null,
      houseOrPlot: property?.house_or_plot ?? null,
      paciNo: property?.paci_no ?? null,
      propertyType: property?.property_type ?? "residential",
    },
    units: ordered.map((u) => ({
      label: u.label,
      type: u.type,
      typeLabel: u.type_label,
      paciNo: u.paci_no,
    })),
  };
}

export function varsInput(
  c: Omit<TemplateVarsInput, "owner" | "tenant" | "property" | "units" | "coTenants">,
  parties: ContractPartyData,
): TemplateVarsInput {
  return {
    ...c,
    owner: parties.owner,
    tenant: parties.tenant,
    coTenants: parties.coTenants,
    property: { ...parties.property },
    units: parties.units,
  };
}

export function renderWithChecked(
  tpl: ContractTemplate,
  input: TemplateVarsInput,
  overrides: ClauseOverrides,
  custom: { key: string; text: string }[],
): {
  rendered: RenderedContract;
  unresolvedRefs: UnresolvedClauseRef[];
  staleEdits: StaleEdit[];
} {
  return renderContractChecked(
    tpl,
    buildTemplateVars(input),
    overrides,
    custom.filter((c) => c.key !== "initial_temporary_discount"),
  );
}

export function renderWith(
  tpl: ContractTemplate,
  input: TemplateVarsInput,
  overrides: ClauseOverrides,
  custom: { key: string; text: string }[],
): RenderedContract {
  return renderWithChecked(tpl, input, overrides, custom).rendered;
}

export interface PrintableContract {
  rendered: RenderedContract | null;
  parties: ContractPartyData;
  fileName: string;
  contractNo: string;
  /** Agreed discounts (initial and temporary), oldest first; empty when none. */
  discounts: import("@/components/print/contract-document").ContractDiscountLine[];
}

/** Everything a printed or exported contract needs: the clauses as saved (drafts: as currently rendered), parties and a descriptive file name. */
export async function loadPrintableContract(db: DB, id: string): Promise<PrintableContract | null> {
  const { data: c } = await db
    .from("contracts")
    .select("*, contract_units(unit_id, units(label, type, type_label)), properties(name)")
    .eq("id", id)
    .maybeSingle();
  if (!c) return null;
  const parties = await loadParties(db, {
    ownerId: c.owner_id,
    coTenantIds: c.co_tenant_ids,
    tenantId: c.tenant_id,
    propertyId: c.property_id,
    unitIds: (c.contract_units ?? []).map((u) => u.unit_id),
  });
  const tpl = await loadTemplate(db, c.type, c.template_id);
  const current = renderWith(
    tpl,
    varsInput(
      {
        contractNo: c.contract_no,
        initialDiscount:
          c.initial_discount as import("@/domain/templates").TemplateVarsInput["initialDiscount"],
        type: c.type,
        contractDate: c.contract_date,
        startDate: c.start_date,
        firstCollectionDate: c.first_collection_date,
        endDate: c.end_date,
        termMonths: c.term_months,
        autoRenew: c.auto_renew,
        monthlyRentFils: c.monthly_rent_fils,
        purpose: c.purpose,
        utilitiesParty: c.utilities_party,
        waterParty: (c.water_party as "owner" | "tenant" | null) ?? c.utilities_party,
        electricityFixedFils: c.electricity_fixed_fils,
        freeMonths: c.free_months,
        noticePeriodMonths: c.notice_period_months,
        securityDepositFils: c.security_deposit_fils,
      },
      parties,
    ),
    (c.clause_overrides ?? {}) as ClauseOverrides,
    (c.custom_clauses ?? []) as { key: string; text: string }[],
  );
  const saved = c.rendered_clauses as unknown as RenderedContract | null;
  const rendered =
    !saved || c.status === "draft" ? current : restoreContractPresentation(saved, current);
  const { data: discountRows } = await db
    .from("contract_discounts")
    .select("from_period, to_period, amount_fils, reason")
    .eq("contract_id", id)
    .order("from_period");
  const discounts = (discountRows ?? []).map((d) => ({
    fromPeriod: d.from_period,
    toPeriod: d.to_period,
    amountFils: d.amount_fils,
    reason: d.reason,
  }));
  const units = (c.contract_units ?? []).flatMap((u) => {
    const x = u.units as unknown as {
      label: string;
      type: UnitType;
      type_label: string | null;
    } | null;
    return x ? [{ label: x.label, type: x.type, typeLabel: x.type_label }] : [];
  });
  return {
    rendered,
    parties,
    contractNo: c.contract_no,
    discounts,
    fileName: contractFileName({
      contractNo: c.contract_no,
      propertyName: (c.properties as unknown as { name: string } | null)?.name,
      units,
    }),
  };
}
