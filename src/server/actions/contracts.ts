"use server";
import { appendNote, canCancelSecurityDeposit, depositCancelNote } from "@/domain/deposit-cancel";
import { revalidatePath } from "next/cache";
import { supabaseServer } from "@/lib/supabase/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { requireActionContext, ActionError } from "@/lib/auth";
import { run } from "@/server/action";
import { z } from "zod";
import {
  AUTO_CHARGE_KINDS,
  canDeleteContract,
  contractDeleteBlockers,
  type ContractDeleteFacts,
  type ContractWipeFacts,
  type DeleteBlocker,
} from "@/domain/contract-delete";
import { can } from "@/lib/permissions";
import { resolveTerminationVoids, terminationVoidReason } from "@/domain/termination-voids";
import {
  cancellableCurrentDues,
  resolveTerminationDues,
  terminationDueReason,
} from "@/domain/termination-dues";
import {
  contractDraftSchema,
  addDepositSchema,
  discountSchema,
  noticeSchema,
  renewSchema,
  revisionSchema,
  terminateSchema,
  type ContractDraftInput,
} from "@/lib/schemas/contract";
import {
  loadParties,
  loadTemplate,
  renderWithChecked,
  varsInput,
} from "@/server/queries/contracts";
import { ensureChargesUntil, MATERIALIZE_AHEAD } from "@/server/billing/ensure-charges";
import { uploadAttachment } from "./files";
import {
  addPeriods,
  contractEndDate,
  maxDate,
  periodEnd,
  periodOf,
  todayKuwait,
} from "@/domain/dates";
import {
  canPerform,
  earlyExitPenalty,
  expectedMoveOut,
  formatContractNo,
  renewalTerms,
  terminationSettlement,
  validateTerms,
} from "@/domain/contracts";
import { generateSchedule, rentForPeriod } from "@/domain/schedule";
import { allocateFIFO } from "@/domain/allocation";
import { arrearsAsOf } from "@/domain/ledger";
import { validateCivilId } from "@/domain/validation";
import type { ClauseOverrides, RenderedContract } from "@/domain/templates";
import type { ContractStatus } from "@/domain/types";
import { formatDate } from "@/domain/dates";
import { notifyEvent } from "@/server/notify/events";
import type { SessionContext } from "@/lib/auth";

/** Tenant / property / unit labels for contract notifications. */
async function contractLabels(id: string) {
  const db = await supabaseServer();
  const { data } = await db
    .from("contracts")
    .select(
      "property_id, tenants(full_name), properties(name), contract_units(unit_id, units(label, sort_order))",
    )
    .eq("id", id)
    .single();
  const units = (
    (data?.contract_units ?? []) as unknown as {
      unit_id: string;
      units: { label: string; sort_order: number } | null;
    }[]
  ).sort((a, b) => (a.units?.sort_order ?? 0) - (b.units?.sort_order ?? 0));
  return {
    propertyId: data?.property_id ?? null,
    tenant: (data?.tenants as unknown as { full_name: string } | null)?.full_name ?? "",
    property: (data?.properties as unknown as { name: string } | null)?.name ?? "",
    unit: units.map((u) => u.units?.label ?? "").join(", "),
    units: units.map((u) => ({ id: u.unit_id, label: u.units?.label ?? "" })),
  };
}

async function notifyVacated(ctx: SessionContext, id: string, moveOut: string) {
  const l = await contractLabels(id);
  for (const u of l.units) {
    await notifyEvent(ctx, "unit_vacant", {
      url: `/units/${u.id}`,
      entityType: "unit",
      entityId: u.id,
      propertyId: l.propertyId,
      property: l.property,
      unit: u.label,
      dedupeKey: `vacant:${u.id}:${moveOut}`,
    }).catch(() => {});
  }
}

const reval = () => revalidatePath("/[locale]", "layout");
const until = () => addPeriods(periodOf(todayKuwait()), MATERIALIZE_AHEAD);

function rowFrom(orgId: string, d: ReturnType<typeof contractDraftSchema.parse>) {
  return {
    org_id: orgId,
    type: d.type,
    template_id: d.templateId ?? null,
    tenant_id: d.tenantId,
    co_tenant_ids: d.coTenantIds,
    initial_discount: d.initialDiscount ?? null,
    property_id: d.propertyId,
    owner_id: d.ownerId ?? null,
    contract_date: d.contractDate,
    start_date: d.startDate,
    first_collection_date: d.firstCollectionDate,
    term_months: d.termMonths,
    end_date: contractEndDate(d.startDate, d.termMonths),
    auto_renew: d.autoRenew,
    renewal_term_months: d.renewalTermMonths ?? null,
    monthly_rent_fils: d.monthlyRentFils,
    purpose: d.purpose,
    utilities_party: d.utilitiesParty,
    water_party: d.waterParty ?? d.utilitiesParty,
    electricity_fixed_fils: d.electricityFixedFils,
    free_months: d.freeMonths,
    free_months_penalty_window_months: d.freeMonthsPenaltyWindowMonths,
    notice_period_months: d.noticePeriodMonths,
    security_deposit_fils: d.securityDepositFils,
    deposit_status: d.securityDepositFils > 0 ? ("held" as const) : ("none" as const),
    annual_increase_kind: d.annualIncrease?.kind ?? null,
    annual_increase_value: d.annualIncrease?.value ?? null,
    annual_increase_every_months: d.annualIncrease?.everyMonths ?? null,
    clause_overrides: d.clauseOverrides,
    custom_clauses: d.customClauses,
    notes: d.notes,
  };
}

async function replaceUnits(
  db: Awaited<ReturnType<typeof supabaseServer>>,
  orgId: string,
  contractId: string,
  unitIds: string[],
  shares?: number[] | null,
) {
  const del = await db.from("contract_units").delete().eq("contract_id", contractId);
  if (del.error) throw del.error;
  const ins = await db.from("contract_units").insert(
    unitIds.map((u, i) => ({
      org_id: orgId,
      contract_id: contractId,
      unit_id: u,
      rent_share_fils: shares?.[i] ?? null,
    })),
  );
  if (ins.error) throw ins.error;
}

async function validateDraftParties(
  db: Awaited<ReturnType<typeof supabaseServer>>,
  d: ReturnType<typeof contractDraftSchema.parse>,
) {
  if (!d.ownerId) throw new ActionError("validation");
  const [{ data: owner }, { data: tenant }, { data: units }] = await Promise.all([
    db
      .from("property_owners")
      .select("owner_id")
      .eq("property_id", d.propertyId)
      .eq("owner_id", d.ownerId)
      .maybeSingle(),
    db.from("tenants").select("id, archived_at").eq("id", d.tenantId).maybeSingle(),
    db
      .from("units")
      .select("id")
      .eq("property_id", d.propertyId)
      .eq("active", true)
      .in("id", d.unitIds),
  ]);
  if (
    !owner ||
    !tenant ||
    tenant.archived_at ||
    units?.length !== new Set(d.unitIds).size ||
    new Set(d.coTenantIds).size !== d.coTenantIds.length ||
    d.coTenantIds.includes(d.tenantId)
  )
    throw new ActionError("validation");
}

/** Creates or updates a draft (autosave from the wizard). */
export async function saveContractDraft(id: string | null, input: ContractDraftInput) {
  return run(async () => {
    const ctx = await requireActionContext("manage_contracts");
    const d = contractDraftSchema.parse(input);
    const db = await supabaseServer();
    await validateDraftParties(db, d);
    if (id) {
      const { data: cur } = await db.from("contracts").select("status").eq("id", id).single();
      if (cur?.status !== "draft") throw new ActionError("invalid_transition");
      const { error } = await db.from("contracts").update(rowFrom(ctx.orgId, d)).eq("id", id);
      if (error) throw error;
      await replaceUnits(db, ctx.orgId, id, d.unitIds, d.unitShares);
      reval();
      return id;
    }
    const { data, error } = await db
      .from("contracts")
      .insert({
        ...rowFrom(ctx.orgId, d),
        contract_no: `DRAFT-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
        status: "draft",
      })
      .select("id")
      .single();
    if (error) throw error;
    await replaceUnits(db, ctx.orgId, data.id, d.unitIds, d.unitShares);
    reval();
    return data.id;
  });
}

export interface ContractPreview {
  rendered: RenderedContract;
  schedule: {
    period: string;
    kind: string;
    amountFils: number;
    waivedValueFils: number;
    dueDate: string;
  }[];
  warnings: string[];
  /** Numbers of clauses that refer to a clause this contract does not contain. */
  unresolvedClauseNumbers: number[];
  /** Hand-edited texts whose generated wording changed since the edit (number null = preamble/closing). */
  staleEdits: { key: string; number: number | null }[];
  dayName: string;
}

/** Live preview for the wizard's clauses/review steps (rendered clauses, first charges, warnings). */
export async function previewContract(
  input: ContractDraftInput,
  excludeContractId?: string | null,
) {
  return run(async (): Promise<ContractPreview> => {
    await requireActionContext("manage_contracts");
    const d = contractDraftSchema.parse(input);
    const db = await supabaseServer();
    await validateDraftParties(db, d);
    const [tpl, parties] = await Promise.all([
      loadTemplate(db, d.type, d.templateId),
      loadParties(db, d),
    ]);
    const endDate = contractEndDate(d.startDate, d.termMonths);
    const { rendered, unresolvedRefs, staleEdits } = renderWithChecked(
      tpl,
      varsInput(
        {
          contractNo: "—",
          initialDiscount: d.initialDiscount,
          type: d.type,
          contractDate: d.contractDate,
          startDate: d.startDate,
          firstCollectionDate: d.firstCollectionDate,
          endDate,
          termMonths: d.termMonths,
          autoRenew: d.autoRenew,
          monthlyRentFils: d.monthlyRentFils,
          purpose: d.purpose,
          utilitiesParty: d.utilitiesParty,
          waterParty: d.waterParty ?? d.utilitiesParty,
          electricityFixedFils: d.electricityFixedFils,
          freeMonths: d.freeMonths,
          noticePeriodMonths: d.noticePeriodMonths,
          securityDepositFils: d.securityDepositFils,
        },
        parties,
      ),
      d.clauseOverrides,
      d.customClauses,
    );
    const schedule = generateSchedule({
      startDate: d.startDate,
      endDate,
      firstCollectionDate: d.firstCollectionDate,
      monthlyRentFils: d.monthlyRentFils,
      electricityFixedFils: d.electricityFixedFils,
      annualIncrease: d.annualIncrease ?? null,
    }).slice(0, 8);
    const warnings: string[] = [...validateTerms(d)];
    if (parties.tenant.civilId && !validateCivilId(parties.tenant.civilId).checksumValid)
      warnings.push("tenant_civil_id_checksum");
    // Overlap with live contracts on the same units.
    const { data: live } = await db
      .from("contract_units")
      .select("contract_id, contracts!inner(start_date, end_date, move_out_date, status)")
      .in("unit_id", d.unitIds)
      .in("contracts.status", ["active", "notice_given"]);
    const overlaps = (live ?? []).filter((r) => {
      if (r.contract_id === excludeContractId) return false;
      const c = r.contracts as unknown as {
        start_date: string;
        end_date: string;
        move_out_date: string | null;
      };
      const end = c.move_out_date && c.move_out_date < c.end_date ? c.move_out_date : c.end_date;
      return c.start_date <= endDate && d.startDate <= end;
    });
    if (overlaps.length) warnings.push("overlap");
    if (unresolvedRefs.length) warnings.push("unresolved_clause_ref");
    if (staleEdits.length) warnings.push("edited_text_stale");
    const unresolvedClauseNumbers = [
      ...new Set(unresolvedRefs.flatMap((u) => (u.number === null ? [] : [u.number]))),
    ];
    const { dayNameAr } = await import("@/domain/dates");
    return {
      rendered,
      schedule,
      warnings,
      unresolvedClauseNumbers,
      staleEdits,
      dayName: dayNameAr(d.contractDate),
    };
  });
}

async function renderFor(
  db: Awaited<ReturnType<typeof supabaseServer>>,
  contractId: string,
  contractNo: string,
) {
  const { data: c, error } = await db
    .from("contracts")
    .select("*, contract_units(unit_id)")
    .eq("id", contractId)
    .single();
  if (error) throw error;
  const tpl = await loadTemplate(db, c.type, c.template_id);
  const parties = await loadParties(db, {
    ownerId: c.owner_id,
    coTenantIds: c.co_tenant_ids,
    tenantId: c.tenant_id,
    propertyId: c.property_id,
    unitIds: (c.contract_units ?? []).map((u) => u.unit_id),
  });
  const { rendered, unresolvedRefs, staleEdits } = renderWithChecked(
    tpl,
    varsInput(
      {
        contractNo,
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
  return {
    contract: c,
    rendered,
    unresolvedRefs,
    staleEdits,
    templateId: tpl.id,
    templateVersion: tpl.version,
  };
}

/** Activates a draft: allocates the gapless number, freezes the rendered clauses and generates charges. */
export async function activateContract(id: string) {
  return run(async () => {
    const ctx = await requireActionContext("manage_contracts");
    const db = await supabaseServer();
    const { data: c } = await db
      .from("contracts")
      .select("status, type, contract_date, contract_no, initial_discount")
      .eq("id", id)
      .single();
    if (!c || !canPerform(c.status as ContractStatus, "activate"))
      throw new ActionError("invalid_transition");
    // Checked before a number is allocated, so a blocked activation never uses up a gapless number.
    const check = await renderFor(db, id, "—");
    if (check.unresolvedRefs.length) throw new ActionError("unresolved_clause_ref");
    if (check.staleEdits.length) throw new ActionError("edited_text_stale");
    const year = Number(c.contract_date.slice(0, 4));
    const key = c.type === "residential" ? "contract_residential" : "contract_investment";
    const { data: seq, error: seqErr } = await db.rpc("next_number", {
      p_org: ctx.orgId,
      p_key: key,
      p_year: year,
    });
    if (seqErr) throw seqErr;
    const prefix =
      c.type === "residential"
        ? ctx.settings.numbering.contractResidential
        : ctx.settings.numbering.contractInvestment;
    const contractNo = formatContractNo(c.type, year, seq as number).replace(/^[RI]/, prefix);
    const { rendered, templateId, templateVersion } = await renderFor(db, id, contractNo);
    const { error } = await db
      .from("contracts")
      .update({
        status: "active",
        contract_no: contractNo,
        template_id: templateId,
        rendered_clauses: { ...rendered, templateVersion } as never,
        activated_at: new Date().toISOString(),
      })
      .eq("id", id);
    if (error) throw error;
    await ensureChargesUntil(ctx.orgId, until(), ctx.settings, [id]);
    reval();
    return contractNo;
  });
}

export async function recordNotice(
  id: string,
  input: { noticeDate: string; expectedMoveOut?: string | null },
) {
  return run(async () => {
    const ctx = await requireActionContext("manage_contracts");
    const d = noticeSchema.parse(input);
    const db = await supabaseServer();
    const { data: c } = await db
      .from("contracts")
      .select("status, notice_period_months")
      .eq("id", id)
      .single();
    if (!c || !canPerform(c.status as ContractStatus, "record_notice"))
      throw new ActionError("invalid_transition");
    const { error } = await db
      .from("contracts")
      .update({
        status: "notice_given",
        notice_date: d.noticeDate,
        expected_move_out:
          d.expectedMoveOut ?? expectedMoveOut(d.noticeDate, c.notice_period_months),
      })
      .eq("id", id);
    if (error) throw error;
    const l = await contractLabels(id);
    await notifyEvent(ctx, "notice_recorded", {
      url: `/contracts/${id}`,
      contractId: id,
      entityType: "contract",
      entityId: id,
      propertyId: l.propertyId,
      tenant: l.tenant,
      property: l.property,
      unit: l.unit,
      date: formatDate(d.expectedMoveOut ?? expectedMoveOut(d.noticeDate, c.notice_period_months)),
      dedupeKey: `notice:${id}:${d.noticeDate}`,
    }).catch(() => {});
    reval();
  });
}

/** Rent revision from a date: updates unpaid materialized rent charges from that period on. */
export async function reviseRent(
  id: string,
  input: { effectiveFrom: string; monthlyRentFils: number; reason?: string | null },
) {
  return run(async () => {
    const ctx = await requireActionContext("manage_contracts");
    const d = revisionSchema.parse(input);
    const db = await supabaseServer();
    const { data: c } = await db.from("contracts").select("*").eq("id", id).single();
    if (!c || !canPerform(c.status as ContractStatus, "revise_rent"))
      throw new ActionError("invalid_transition");
    const ins = await db.from("contract_rent_revisions").insert({
      org_id: ctx.orgId,
      contract_id: id,
      effective_from: d.effectiveFrom,
      monthly_rent_fils: d.monthlyRentFils,
      reason: d.reason,
    });
    if (ins.error) throw ins.error;
    const { data: revisions, error: revisionsError } = await db
      .from("contract_rent_revisions")
      .select("effective_from,monthly_rent_fils,created_at")
      .eq("contract_id", id);
    if (revisionsError) throw revisionsError;
    const rentAt = (period: string) =>
      rentForPeriod(
        {
          startDate: c.start_date,
          endDate: c.end_date,
          firstCollectionDate: c.first_collection_date,
          monthlyRentFils: c.monthly_rent_fils,
          revisions: (revisions ?? []).map((r) => ({
            effectiveFrom: r.effective_from,
            monthlyRentFils: r.monthly_rent_fils,
            createdAt: r.created_at,
          })),
        },
        period,
      );
    const { data: charges } = await db
      .from("v_charge_balances")
      .select("charge_id, period, kind, allocated_fils")
      .eq("contract_id", id)
      .eq("kind", "rent")
      .gte("period", periodOf(d.effectiveFrom));
    for (const ch of charges ?? []) {
      if ((ch.allocated_fils ?? 0) > rentAt(ch.period!)) continue;
      const u = await db
        .from("charges")
        .update({ amount_fils: rentAt(ch.period!) })
        .eq("id", ch.charge_id!);
      if (u.error && u.error.hint !== "period_closed") throw u.error;
    }
    const free = await db
      .from("charges")
      .select("id,period")
      .eq("contract_id", id)
      .eq("kind", "free")
      .gte("period", periodOf(d.effectiveFrom));
    for (const f of free.data ?? [])
      await db
        .from("charges")
        .update({ waived_value_fils: rentAt(f.period) })
        .eq("id", f.id);
    reval();
  });
}

/** Add a security deposit to a live contract that was created without one. Records no payment. */
export async function addSecurityDeposit(id: string, input: { depositFils: number }) {
  return run(async () => {
    await requireActionContext("manage_contracts");
    const d = addDepositSchema.parse(input);
    const db = await supabaseServer();
    const { data: c } = await db
      .from("contracts")
      .select("status, security_deposit_fils")
      .eq("id", id)
      .single();
    if (!c || !canPerform(c.status as ContractStatus, "add_deposit"))
      throw new ActionError("invalid_transition");
    if (c.security_deposit_fils > 0) throw new ActionError("invalid_transition");
    const { error } = await db
      .from("contracts")
      .update({ security_deposit_fils: d.depositFils, deposit_status: "held" })
      .eq("id", id);
    if (error) throw error;
    reval();
  });
}

/**
 * Cancel a security deposit entered by mistake (wrong amount): clears it so a correct one can be added.
 * Needs a reason; no payment is touched (the deposit never recorded one). Who/when is in the audit log,
 * amount and reason are kept in the contract notes.
 */
export async function cancelSecurityDeposit(id: string, reason: string) {
  return run(async () => {
    await requireActionContext("manage_contracts");
    if (!reason.trim()) throw new ActionError("validation");
    const db = await supabaseServer();
    const { data: c } = await db
      .from("contracts")
      .select("status, security_deposit_fils, deposit_status, notes")
      .eq("id", id)
      .single();
    if (
      !c ||
      !canCancelSecurityDeposit({
        status: c.status,
        securityDepositFils: c.security_deposit_fils,
        depositStatus: c.deposit_status,
      })
    )
      throw new ActionError("invalid_transition");
    const line = depositCancelNote(
      c.security_deposit_fils,
      reason,
      new Date().toISOString().slice(0, 10),
    );
    const { data: upd, error } = await db
      .from("contracts")
      .update({
        security_deposit_fils: 0,
        deposit_status: "none",
        notes: appendNote(c.notes, line),
      })
      .eq("id", id)
      .eq("deposit_status", "held")
      .select("id");
    if (error) throw error;
    if (!upd?.length) throw new ActionError("invalid_transition");
    reval();
  });
}

/** Renew: new linked contract starting the day after the old end; old → renewed. */
export async function renewContract(
  id: string,
  input: { termMonths: number; monthlyRentFils: number; activate?: boolean },
) {
  return run(async () => {
    const ctx = await requireActionContext("manage_contracts");
    const d = renewSchema.parse(input);
    const db = await supabaseServer();
    const { data: c } = await db
      .from("contracts")
      .select("*, contract_units(unit_id, rent_share_fils)")
      .eq("id", id)
      .single();
    if (!c || !canPerform(c.status as ContractStatus, "renew"))
      throw new ActionError("invalid_transition");
    const terms = renewalTerms({
      endDate: c.end_date,
      termMonths: c.term_months,
      renewalTermMonths: d.termMonths,
      monthlyRentFils: c.monthly_rent_fils,
      newRentFils: d.monthlyRentFils,
    });
    const { data: ongoing, error: discountError } = await db
      .from("contract_discounts")
      .select("amount_fils,reason")
      .eq("contract_id", id)
      .is("to_period", null)
      .lte("from_period", c.end_date.slice(0, 7))
      .maybeSingle();
    if (discountError) throw discountError;
    if (ongoing && ongoing.amount_fils > terms.monthlyRentFils)
      throw new ActionError("invalidAmount");
    const { data: created, error } = await db
      .from("contracts")
      .insert({
        org_id: ctx.orgId,
        contract_no: `DRAFT-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
        type: c.type,
        template_id: c.template_id,
        tenant_id: c.tenant_id,
        co_tenant_ids: c.co_tenant_ids,
        initial_discount: ongoing
          ? {
              fromPeriod: terms.firstCollectionDate.slice(0, 7),
              toPeriod: null,
              amountFils: ongoing.amount_fils,
              reason: ongoing.reason,
            }
          : null,
        property_id: c.property_id,
        owner_id: c.owner_id,
        contract_date: todayKuwait(),
        start_date: terms.startDate,
        first_collection_date: terms.firstCollectionDate,
        term_months: terms.termMonths,
        end_date: terms.endDate,
        auto_renew: c.auto_renew,
        renewal_term_months: c.renewal_term_months,
        monthly_rent_fils: terms.monthlyRentFils,
        purpose: c.purpose,
        utilities_party: c.utilities_party,
        water_party: c.water_party,
        electricity_fixed_fils: c.electricity_fixed_fils,
        free_months: 0,
        free_months_penalty_window_months: c.free_months_penalty_window_months,
        notice_period_months: c.notice_period_months,
        security_deposit_fils: c.security_deposit_fils,
        deposit_status: c.deposit_status,
        clause_overrides: c.clause_overrides,
        custom_clauses: c.custom_clauses,
        renewed_from_id: c.id,
        status: "draft",
      })
      .select("id")
      .single();
    if (error) throw error;
    await replaceUnits(
      db,
      ctx.orgId,
      created.id,
      (c.contract_units ?? []).map((u) => u.unit_id),
      (c.contract_units ?? []).every((u) => u.rent_share_fils !== null)
        ? (c.contract_units ?? []).map((u) => u.rent_share_fils!)
        : null,
    );
    const upd = await db.from("contracts").update({ status: "renewed" }).eq("id", id);
    if (upd.error) throw upd.error;
    if (d.activate) {
      const r = await activateContract(created.id);
      if (!r.ok) {
        await db.from("contracts").update({ status: c.status }).eq("id", id);
        throw new ActionError(r.error);
      }
    }
    reval();
    return created.id;
  });
}

export interface TerminationQuote {
  arrearsFils: number;
  penaltyFils: number;
  depositFils: number;
  depositAppliedFils: number;
  refundFils: number;
  remainingDueFils: number;
}

/** Computes the termination settlement for a move-out date (shown before confirming). */
export async function quoteTermination(id: string, moveOutDate: string, penaltyOverride?: number) {
  return run(async (): Promise<TerminationQuote> => {
    await requireActionContext("manage_contracts");
    const db = await supabaseServer();
    const { data: c } = await db
      .from("contracts")
      .select(
        "type, start_date, free_months, free_months_penalty_window_months, monthly_rent_fils, security_deposit_fils",
      )
      .eq("id", id)
      .single();
    if (!c) throw new ActionError("notFound");
    const [{ data: charges }, { data: payments }, { data: allocs }, { data: adjustments }] =
      await Promise.all([
        db
          .from("charges")
          .select("id, contract_id, period, kind, amount_fils, waived_value_fils, due_date, voided")
          .eq("contract_id", id)
          .eq("voided", false),
        db
          .from("payments")
          .select("id, contract_id, amount_fils, received_at, voided")
          .eq("contract_id", id)
          .eq("voided", false),
        db
          .from("payment_allocations")
          .select("payment_id, charge_id, amount_fils, payments!inner(contract_id)")
          .eq("payments.contract_id", id),
        db
          .from("adjustments")
          .select("id,contract_id,charge_id,kind,amount_fils,adjustment_date,reason")
          .eq("contract_id", id),
      ]);
    const lastPeriod = periodOf(moveOutDate);
    const ledger = {
      adjustments: (adjustments ?? []).map((a) => ({
        id: a.id,
        contractId: a.contract_id,
        chargeId: a.charge_id,
        kind: a.kind,
        amountFils: a.amount_fils,
        date: a.adjustment_date,
        reason: a.reason,
      })),
      charges: (charges ?? [])
        .filter((ch) => ch.period <= lastPeriod)
        .map((ch) => ({
          id: ch.id,
          contractId: id,
          period: ch.period,
          kind: ch.kind,
          amountFils: ch.amount_fils,
          waivedValueFils: ch.waived_value_fils,
          dueDate: ch.due_date,
        })),
      payments: (payments ?? []).map((p) => ({
        id: p.id,
        contractId: id,
        amountFils: p.amount_fils,
        receivedAt: p.received_at,
      })),
      allocations: (allocs ?? []).map((a) => ({
        paymentId: a.payment_id,
        chargeId: a.charge_id,
        amountFils: a.amount_fils,
      })),
    };
    const arrears = arrearsAsOf(ledger, maxDate(todayKuwait(), periodEnd(lastPeriod)));
    const penalty =
      penaltyOverride ??
      earlyExitPenalty(
        {
          type: c.type,
          startDate: c.start_date,
          freeMonths: c.free_months,
          freeMonthsPenaltyWindowMonths: c.free_months_penalty_window_months,
          monthlyRentFils: c.monthly_rent_fils,
        },
        moveOutDate,
      );
    const s = terminationSettlement({
      arrearsFils: arrears,
      penaltyFils: penalty,
      securityDepositFils: c.security_deposit_fils,
    });
    return {
      arrearsFils: arrears,
      penaltyFils: penalty,
      depositFils: c.security_deposit_fils,
      depositAppliedFils: s.depositAppliedFils,
      refundFils: s.refundFils,
      remainingDueFils: s.remainingDueFils,
    };
  });
}

/**
 * Terminate: sets move-out, voids charges after the move-out month (releasing
 * any advance allocations into credit), adds the early-exit penalty charge,
 * and applies the security deposit against what is owed.
 */
export async function terminateContract(
  id: string,
  input: {
    moveOutDate: string;
    reason: string;
    penaltyFils: number;
    /** Opt-in: payments / prepared receipts of this contract to void, chosen and confirmed by the user. */
    voidPaymentIds?: string[];
    voidReceiptIds?: string[];
    /** Opt-in: unpaid current-month rent charge(s) of this contract to cancel, chosen and confirmed by the user. */
    voidDueChargeIds?: string[];
  },
) {
  return run(async () => {
    const ctx = await requireActionContext("manage_contracts");
    const d = terminateSchema.parse(input);
    const db = await supabaseServer();
    const admin = supabaseAdmin();
    // Validate the opt-in voids BEFORE changing anything.
    const reqPayments = z
      .array(z.string().uuid())
      .max(200)
      .parse(input.voidPaymentIds ?? []);
    const reqReceipts = z
      .array(z.string().uuid())
      .max(200)
      .parse(input.voidReceiptIds ?? []);
    let toVoid = { paymentIds: [] as string[], receiptIds: [] as string[], totalFils: 0 };
    if (reqPayments.length || reqReceipts.length) {
      await requireActionContext("void_payment");
      await requireActionContext("record_payment");
      const [pp, rr] = await Promise.all([
        db.from("payments").select("id, amount_fils, voided").eq("contract_id", id),
        db.from("collection_receipts").select("id, amount_fils, status").eq("contract_id", id),
      ]);
      if (pp.error) throw pp.error;
      if (rr.error) throw rr.error;
      try {
        toVoid = resolveTerminationVoids(
          (pp.data ?? []).map((p) => ({ id: p.id, amountFils: p.amount_fils, voided: p.voided })),
          (rr.data ?? []).map((r) => ({ id: r.id, amountFils: r.amount_fils, status: r.status })),
          reqPayments,
          reqReceipts,
        );
      } catch {
        throw new ActionError("validation");
      }
    }
    const { data: c } = await db
      .from("contracts")
      .select("status, tenant_id, security_deposit_fils")
      .eq("id", id)
      .single();
    if (!c || !canPerform(c.status as ContractStatus, "terminate"))
      throw new ActionError("invalid_transition");
    const lastPeriod = periodOf(d.moveOutDate);
    // Opt-in cancel of the unpaid current-month rent: validated BEFORE changing anything.
    const reqDues = z
      .array(z.string().uuid())
      .max(50)
      .parse(input.voidDueChargeIds ?? []);
    let dueVoid = { chargeIds: [] as string[], totalFils: 0 };
    if (reqDues.length) {
      await requireActionContext("void_payment");
      const { data: bal, error: be } = await db
        .from("v_charge_balances")
        .select("charge_id, period, kind, amount_fils, outstanding_fils")
        .eq("contract_id", id);
      if (be) throw be;
      try {
        dueVoid = resolveTerminationDues(
          (bal ?? []).map((b) => ({
            id: b.charge_id!,
            kind: b.kind!,
            period: b.period!,
            amountFils: Number(b.amount_fils),
            outstandingFils: Number(b.outstanding_fils),
          })),
          periodOf(todayKuwait()),
          lastPeriod,
          reqDues,
        );
      } catch {
        throw new ActionError("validation");
      }
    }
    const { data: future } = await db
      .from("charges")
      .select("id")
      .eq("contract_id", id)
      .eq("voided", false)
      .gt("period", lastPeriod);
    const futureIds = (future ?? []).map((f) => f.id);
    if (futureIds.length) {
      const rel = await admin.from("payment_allocations").delete().in("charge_id", futureIds);
      if (rel.error) throw rel.error;
      const v = await db
        .from("charges")
        .update({ voided: true, void_reason: `terminated ${d.moveOutDate}` })
        .in("id", futureIds);
      if (v.error) throw v.error;
    }
    if (dueVoid.chargeIds.length) {
      // Fully unpaid (validated above), so there are no allocations to release. Kept on record with a reason.
      const dv = await db
        .from("charges")
        .update({
          voided: true,
          void_reason: terminationDueReason(d.reason, d.moveOutDate),
        })
        .in("id", dueVoid.chargeIds);
      if (dv.error) throw dv.error;
    }
    const upd = await db
      .from("contracts")
      .update({ status: "terminated", move_out_date: d.moveOutDate, termination_reason: d.reason })
      .eq("id", id);
    if (upd.error) throw upd.error;
    if (d.penaltyFils > 0) {
      const p = await db.from("charges").insert({
        org_id: ctx.orgId,
        contract_id: id,
        period: lastPeriod,
        kind: "penalty",
        amount_fils: d.penaltyFils,
        due_date: d.moveOutDate,
        description: "غرامة الإخلاء المبكر (قيمة الأشهر المجانية)",
      });
      if (p.error) throw p.error;
    }
    // Released advances become credit → consume against remaining charges.
    const { applyCredit } = await import("@/server/billing/ensure-charges");
    await applyCredit(ctx.orgId, [id]);
    // Apply the security deposit to what is still owed.
    const q = await quoteTermination(id, d.moveOutDate, d.penaltyFils);
    if (!q.ok) throw new ActionError(q.error);
    // The penalty is now a charge, so the quote's arrears already include it (quote penalty is informational).
    const settle = terminationSettlement({
      arrearsFils: q.data.arrearsFils,
      penaltyFils: 0,
      securityDepositFils: c.security_deposit_fils,
    });
    if (settle.depositAppliedFils > 0) {
      const { data: pay, error: pe } = await db
        .from("payments")
        .insert({
          org_id: ctx.orgId,
          tenant_id: c.tenant_id,
          contract_id: id,
          amount_fils: settle.depositAppliedFils,
          method: "cash",
          received_at: d.moveOutDate,
          notes: "تسوية مبلغ التأمين عند الإخلاء",
          collected_by: ctx.userId,
        })
        .select("id")
        .single();
      if (pe) throw pe;
      const { data: open } = await db
        .from("v_charge_balances")
        .select("charge_id, period, kind, due_date, outstanding_fils")
        .eq("contract_id", id)
        .gt("outstanding_fils", 0);
      const r = allocateFIFO(
        settle.depositAppliedFils,
        (open ?? []).map((o) => ({
          id: o.charge_id!,
          period: o.period!,
          kind: o.kind!,
          dueDate: o.due_date!,
          outstandingFils: o.outstanding_fils!,
        })),
      );
      if (r.allocations.length)
        await db.from("payment_allocations").insert(
          r.allocations.map((a) => ({
            org_id: ctx.orgId,
            payment_id: pay.id,
            charge_id: a.chargeId,
            amount_fils: a.amountFils,
          })),
        );
    }
    if (c.security_deposit_fils > 0)
      await db.from("contracts").update({ deposit_status: settle.depositStatus }).eq("id", id);
    const { data: clearance, error: clearanceError } = await db
      .from("contract_clearances")
      .select("id")
      .eq("contract_id", id)
      .single();
    if (clearanceError) throw clearanceError;
    // Opt-in voids run last, through the same RPCs as the manual «إلغاء القيد» (audit fields kept).
    // The deposit settlement above is computed before these, so it is never applied to them.
    const voidReason = terminationVoidReason(d.reason, d.moveOutDate);
    for (const pid of toVoid.paymentIds) {
      const vr = await db.rpc("void_payment", { p_payment: pid, p_reason: voidReason });
      if (vr.error) throw vr.error;
    }
    for (const rid of toVoid.receiptIds) {
      const vr = await db.rpc("void_collection_receipt", { p_id: rid, p_reason: voidReason });
      if (vr.error) throw vr.error;
    }
    await notifyVacated(ctx, id, d.moveOutDate);
    reval();
    return {
      ...q.data,
      voidedPayments: toVoid.paymentIds.length,
      voidedReceipts: toVoid.receiptIds.length,
      voidedFils: toVoid.totalFils,
      voidedDues: dueVoid.chargeIds.length,
      voidedDueFils: dueVoid.totalFils,
      clearanceId: clearance.id,
      depositAppliedFils: settle.depositAppliedFils,
      refundFils: settle.refundFils,
    };
  });
}

/** What «إلغاء التحصيلات المرتبطة» would void for this contract; shown before the user confirms. */
export async function listTerminationVoidCandidates(id: string, moveOutDate?: string) {
  return run(async () => {
    const ctx = await requireActionContext("manage_contracts");
    z.string().uuid().parse(id);
    const db = await supabaseServer();
    const [bal, pp, rr] = await Promise.all([
      db
        .from("v_charge_balances")
        .select("charge_id, period, kind, amount_fils, outstanding_fils")
        .eq("contract_id", id),
      db
        .from("payments")
        .select("id, amount_fils, received_at, receipt_no, system_no, voided")
        .eq("contract_id", id)
        .eq("voided", false)
        .order("received_at"),
      db
        .from("collection_receipts")
        .select("id, amount_fils, document_no, period, status")
        .eq("contract_id", id)
        .eq("status", "prepared")
        .order("period"),
    ]);
    if (bal.error) throw bal.error;
    if (pp.error) throw pp.error;
    if (rr.error) throw rr.error;
    const canVoid = can(ctx.role, "void_payment") && can(ctx.role, "record_payment");
    const moveOutPeriod = periodOf(z.string().date().catch(todayKuwait()).parse(moveOutDate));
    const dues = can(ctx.role, "void_payment")
      ? cancellableCurrentDues(
          (bal.data ?? []).map((b) => ({
            id: b.charge_id!,
            kind: b.kind!,
            period: b.period!,
            amountFils: Number(b.amount_fils),
            outstandingFils: Number(b.outstanding_fils),
          })),
          periodOf(todayKuwait()),
          moveOutPeriod,
        )
      : [];
    return {
      canVoid,
      dues: dues.map((x) => ({ id: x.id, period: x.period, amountFils: x.amountFils })),
      payments: (pp.data ?? []).map((p) => ({
        id: p.id,
        no: p.system_no ?? p.receipt_no ?? "",
        date: p.received_at,
        amountFils: p.amount_fils,
      })),
      receipts: (rr.data ?? []).map((r) => ({
        id: r.id,
        no: r.document_no,
        period: r.period,
        amountFils: r.amount_fils,
      })),
    };
  });
}

/** Marks a naturally finished contract as ended. */
export async function endContract(id: string) {
  return run(async () => {
    const ctx = await requireActionContext("manage_contracts");
    const db = await supabaseServer();
    const { data: c } = await db.from("contracts").select("status").eq("id", id).single();
    if (!c || !canPerform(c.status as ContractStatus, "end"))
      throw new ActionError("invalid_transition");
    const { error } = await db.from("contracts").update({ status: "ended" }).eq("id", id);
    if (error) throw error;
    await notifyVacated(ctx, id, todayKuwait());
    reval();
  });
}

export async function duplicateContract(id: string) {
  return run(async () => {
    const ctx = await requireActionContext("manage_contracts");
    const db = await supabaseServer();
    const { data: c } = await db
      .from("contracts")
      .select("*, contract_units(unit_id)")
      .eq("id", id)
      .single();
    if (!c) throw new ActionError("notFound");
    const { data, error } = await db
      .from("contracts")
      .insert({
        org_id: ctx.orgId,
        contract_no: `DRAFT-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
        type: c.type,
        template_id: null,
        tenant_id: c.tenant_id,
        co_tenant_ids: c.co_tenant_ids,
        property_id: c.property_id,
        owner_id: c.owner_id,
        contract_date: todayKuwait(),
        start_date: todayKuwait(),
        first_collection_date: todayKuwait(),
        term_months: c.term_months,
        end_date: contractEndDate(todayKuwait(), c.term_months),
        auto_renew: c.auto_renew,
        monthly_rent_fils: c.monthly_rent_fils,
        purpose: c.purpose,
        utilities_party: c.utilities_party,
        water_party: c.water_party,
        electricity_fixed_fils: c.electricity_fixed_fils,
        free_months: c.free_months,
        notice_period_months: c.notice_period_months,
        security_deposit_fils: c.security_deposit_fils,
        clause_overrides: c.clause_overrides,
        custom_clauses: c.custom_clauses,
        status: "draft",
      })
      .select("id")
      .single();
    if (error) throw error;
    reval();
    return data.id;
  });
}

export interface ContractDeleteCheck {
  contractNo: string;
  blockers: DeleteBlocker[];
  /** Everything the wipe removes: payments, receipts, deposit, charges, unit links. */
  wipe: ContractWipeFacts;
}

/**
 * Reads every fact the delete rule needs with the service role, scoped to the caller's org, so a
 * per-property access limit can never hide a payment from the check.
 */
async function loadDeleteFacts(orgId: string, id: string) {
  const admin = supabaseAdmin();
  const { data: c } = await admin
    .from("contracts")
    .select("contract_no, status, security_deposit_fils, deposit_status")
    .eq("id", id)
    .eq("org_id", orgId)
    .maybeSingle();
  if (!c) throw new ActionError("notFound");
  const head = { count: "exact", head: true } as const;
  const [pay, payRows, rec, recRows, disc, legal, ren, clr, charges, units] = await Promise.all([
    admin.from("payments").select("id", head).eq("contract_id", id).eq("org_id", orgId),
    admin
      .from("payments")
      .select("amount_fils, voided, receipt_no")
      .eq("contract_id", id)
      .eq("org_id", orgId)
      .order("created_at", { ascending: false })
      .limit(500),
    admin.from("collection_receipts").select("id", head).eq("contract_id", id).eq("org_id", orgId),
    admin
      .from("collection_receipts")
      .select("document_no, amount_fils, status")
      .eq("contract_id", id)
      .eq("org_id", orgId)
      .order("created_at", { ascending: false })
      .limit(500),
    admin.from("contract_discounts").select("id", head).eq("contract_id", id).eq("org_id", orgId),
    admin.from("legal_cases").select("id", head).eq("contract_id", id).eq("org_id", orgId),
    admin.from("contracts").select("id", head).eq("renewed_from_id", id).eq("org_id", orgId),
    admin.from("contract_clearances").select("id", head).eq("contract_id", id).eq("org_id", orgId),
    admin
      .from("charges")
      .select("id, kind", { count: "exact" })
      .eq("contract_id", id)
      .eq("org_id", orgId)
      .limit(5000),
    admin.from("contract_units").select("id", head).eq("contract_id", id).eq("org_id", orgId),
  ]);
  for (const r of [pay, payRows, rec, recRows, disc, legal, ren, clr, charges, units])
    if (r.error) throw r.error;
  const chargeRows = charges.data ?? [];
  const paymentRows = payRows.data ?? [];
  const receiptRows = recRows.data ?? [];
  const facts: ContractDeleteFacts = {
    status: c.status as string,
    legalCases: legal.count ?? 0,
    renewals: ren.count ?? 0,
  };
  const wipe: ContractWipeFacts = {
    payments: pay.count ?? 0,
    paymentsFils: paymentRows
      .filter((p) => !p.voided)
      .reduce((a, p) => a + Number(p.amount_fils), 0),
    collectionReceipts: rec.count ?? 0,
    receiptsFils: receiptRows
      .filter((r) => r.status !== "void")
      .reduce((a, r) => a + Number(r.amount_fils), 0),
    discounts: disc.count ?? 0,
    manualCharges: chargeRows.filter(
      (r) => !(AUTO_CHARGE_KINDS as readonly string[]).includes(r.kind),
    ).length,
    securityDepositFils: Number(c.security_deposit_fils),
    clearances: clr.count ?? 0,
    charges: charges.count ?? chargeRows.length,
    units: units.count ?? 0,
  };
  if ((charges.count ?? 0) > chargeRows.length) wipe.manualCharges += 1; // too many to verify: warn
  return {
    facts,
    wipe,
    contractNo: c.contract_no as string,
    paymentsSample: paymentRows.slice(0, 50),
    receiptsSample: receiptRows.slice(0, 50),
  };
}

/** For the confirmation sheet: can this contract be deleted, and exactly what the wipe removes. */
export async function checkContractDelete(id: string) {
  return run(async (): Promise<ContractDeleteCheck> => {
    const ctx = await requireActionContext("void_payment");
    if (!can(ctx.role, "manage_contracts")) throw new ActionError("forbidden");
    const { facts, wipe, contractNo } = await loadDeleteFacts(ctx.orgId, id);
    return { contractNo, blockers: contractDeleteBlockers(facts), wipe };
  });
}

/**
 * Delete a contract and wipe every transaction that happened on it, as if it never existed
 * (مسح العقد): payments, collection receipts, discounts, deposit, charges and adjustments all
 * go with it. Only hard blockers remain (legal case, renewal, draft) — see
 * domain/contract-delete. Same permission level as voiding payments.
 *
 * Order matters: receipts reference payments, payments block the contract delete, discounts
 * block it too; the rest (charges, allocations, adjustments, unit links, rent revisions,
 * clearances) cascades with the contract row, so the database itself refuses the delete if a
 * legal case or renewal appeared after the re-check. Payments / receipts / discounts have no
 * manager delete policy (void-only by design), so they are wiped with the service role, still
 * scoped to the caller's org. The row-level audit trigger records the contract and every
 * cascaded row; one explicit entry adds who/why plus a snapshot of the wiped money records.
 */
export async function deleteContract(id: string, input: { reason: string; confirmNo: string }) {
  return run(async () => {
    const ctx = await requireActionContext("void_payment");
    if (!can(ctx.role, "manage_contracts")) throw new ActionError("forbidden");
    const reason = z.string().trim().min(1).max(500).parse(input.reason);
    const { facts, wipe, contractNo, paymentsSample, receiptsSample } = await loadDeleteFacts(
      ctx.orgId,
      id,
    );
    if (input.confirmNo.trim() !== contractNo) throw new ActionError("validation");
    if (!canDeleteContract(facts)) throw new ActionError("contract_has_records");
    const admin = supabaseAdmin();
    for (const table of ["collection_receipts", "payments", "contract_discounts"] as const) {
      const { error } = await admin
        .from(table)
        .delete()
        .eq("contract_id", id)
        .eq("org_id", ctx.orgId);
      if (error) throw error;
    }
    const db = await supabaseServer();
    const { data: del, error } = await db
      .from("contracts")
      .delete()
      .eq("id", id)
      .eq("org_id", ctx.orgId)
      .select("id");
    if (error) throw error;
    if (!del?.length) throw new ActionError("notFound");
    const { error: auditError } = await supabaseAdmin()
      .from("audit_log")
      .insert({
        org_id: ctx.orgId,
        user_id: ctx.userId,
        action: "contract_delete",
        entity_type: "contracts",
        entity_id: id,
        before: {
          contract_no: contractNo,
          status: facts.status,
          wipe: { ...wipe },
          payments: paymentsSample.map((p) => ({ ...p })),
          receipts: receiptsSample.map((r) => ({ ...r })),
        } as never,
        after: { reason },
      });
    if (auditError) console.error("[audit] contract_delete note failed", auditError);
    reval();
  });
}

export async function deleteDraft(id: string) {
  return run(async () => {
    await requireActionContext("manage_contracts");
    const db = await supabaseServer();
    const { data: c } = await db.from("contracts").select("status").eq("id", id).single();
    if (c?.status !== "draft") throw new ActionError("invalid_transition");
    const { error } = await db.from("contracts").delete().eq("id", id);
    if (error) throw error;
    reval();
  });
}

export async function uploadSignedContract(id: string, form: FormData) {
  return run(async () => {
    await requireActionContext("manage_contracts");
    const r = await uploadAttachment("contract", id, form, "contracts");
    if (!r.ok) throw new ActionError(r.error);
    const db = await supabaseServer();
    const { error } = await db
      .from("contracts")
      .update({ signed_file_path: r.data.path })
      .eq("id", id);
    if (error) throw error;
    reval();
  });
}

export async function addTemporaryDiscount(
  contractId: string,
  input: import("zod").input<typeof discountSchema>,
) {
  return run(async () => {
    const ctx = await requireActionContext("manage_contracts");
    const d = discountSchema.parse(input);
    const db = await supabaseServer();
    const { data: c } = await db.from("contracts").select("status").eq("id", contractId).single();
    if (!c || !["active", "notice_given"].includes(c.status))
      throw new ActionError("invalid_transition");
    const { error } = await db.from("contract_discounts").insert({
      org_id: ctx.orgId,
      contract_id: contractId,
      from_period: d.fromPeriod,
      to_period: d.toPeriod,
      amount_fils: d.amountFils,
      reason: d.reason,
    });
    if (error) throw error;
    const { applyCredit } = await import("@/server/billing/ensure-charges");
    await applyCredit(ctx.orgId, [contractId]);
    reval();
  });
}

export async function listContractDiscounts(contractId: string) {
  return run(async () => {
    await requireActionContext("manage_contracts");
    const db = await supabaseServer();
    const { data, error } = await db
      .from("contract_discounts")
      .select("id,from_period,to_period,amount_fils,reason")
      .eq("contract_id", contractId)
      .order("from_period");
    if (error) throw error;
    return data;
  });
}
