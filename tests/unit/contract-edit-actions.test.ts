import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ supabaseAdmin: vi.fn() }));
vi.mock("@/server/billing/ensure-charges", () => ({
  ensureChargesUntil: vi.fn(async () => undefined),
  MATERIALIZE_AHEAD: 3,
}));
vi.mock("@/server/actions/files", () => ({ uploadAttachment: vi.fn() }));

type Row = Record<string, unknown>;
const T: Record<string, Row[]> = {};

/** Minimal in-memory stand-in for the Supabase query builder. Local only, never a real database. */
class Q implements PromiseLike<{ data: unknown; error: null }> {
  private filters: ((r: Row) => boolean)[] = [];
  private op: "select" | "update" | "insert" | "delete" = "select";
  private patch: Row | Row[] = {};
  constructor(private table: string) {}
  select() {
    return this;
  }
  eq(k: string, v: unknown) {
    this.filters.push((r) => r[k] === v);
    return this;
  }
  neq() {
    return this;
  }
  in(k: string, vs: unknown[]) {
    this.filters.push((r) => vs.includes(r[k]));
    return this;
  }
  order() {
    return this;
  }
  limit() {
    return this;
  }
  update(p: Row) {
    this.op = "update";
    this.patch = p;
    return this;
  }
  insert(p: Row | Row[]) {
    this.op = "insert";
    this.patch = p;
    return this;
  }
  delete() {
    this.op = "delete";
    return this;
  }
  private rows() {
    const all = (T[this.table] ??= []);
    return all.filter((r) => this.filters.every((f) => f(r)));
  }
  private run() {
    const all = (T[this.table] ??= []);
    if (this.op === "insert") {
      const items = Array.isArray(this.patch) ? this.patch : [this.patch];
      const made = items.map((p, i) => ({ id: p.id ?? `new-${this.table}-${all.length + i}`, ...p }));
      all.push(...made);
      return made;
    }
    const hit = this.rows();
    if (this.op === "update") hit.forEach((r) => Object.assign(r, this.patch));
    if (this.op === "delete") T[this.table] = all.filter((r) => !hit.includes(r));
    if (this.table === "contracts")
      return hit.map((r) => ({
        ...r,
        contract_units: (T.contract_units ?? []).filter((u) => u.contract_id === r.id),
      }));
    if (this.table === "contract_templates")
      return hit.map((r) => ({ ...r, template_clauses: T.template_clauses ?? [] }));
    return hit;
  }
  single() {
    return Promise.resolve({ data: this.run()[0] ?? null, error: null });
  }
  maybeSingle() {
    return this.single();
  }
  then<A = { data: unknown; error: null }, B = never>(
    ok?: ((v: { data: unknown; error: null }) => A | PromiseLike<A>) | null,
    bad?: ((e: unknown) => B | PromiseLike<B>) | null,
  ): Promise<A | B> {
    return Promise.resolve({ data: this.run(), error: null }).then(ok, bad);
  }
}
const fakeDb = { from: (t: string) => new Q(t), rpc: async () => ({ data: 7, error: null }) };
vi.mock("@/lib/supabase/server", () => ({ supabaseServer: async () => fakeDb }));
vi.mock("@/lib/auth", async () => {
  const actual = await vi.importActual<typeof import("@/lib/auth")>("@/lib/auth").catch(() => null);
  class ActionError extends Error {
    constructor(public code: string) {
      super(code);
    }
  }
  return {
    ...(actual ?? {}),
    ActionError,
    requireActionContext: async () => ({
      orgId: "org1",
      role: "owner",
      settings: { numbering: { contractResidential: "R", contractInvestment: "I" } },
    }),
  };
});

const ids = {
  owner: "00000000-0000-4000-8000-000000000001",
  tenant: "00000000-0000-4000-8000-000000000002",
  prop: "00000000-0000-4000-8000-000000000003",
  unit: "00000000-0000-4000-8000-000000000004",
};
const input = (final: Record<string, { text: string; base: string }>) => ({
  type: "residential" as const,
  ownerId: ids.owner,
  tenantId: ids.tenant,
  propertyId: ids.prop,
  unitIds: [ids.unit],
  contractDate: "2026-11-28",
  startDate: "2026-12-01",
  firstCollectionDate: "2026-12-01",
  termMonths: 12,
  autoRenew: false,
  monthlyRentFils: 300000,
  purpose: "سكن",
  utilitiesParty: "tenant" as const,
  electricityFixedFils: 0,
  freeMonths: 0,
  freeMonthsPenaltyWindowMonths: 0,
  noticePeriodMonths: 1,
  securityDepositFils: 0,
  clauseOverrides: { final },
});

function seed(clauseBody: string) {
  for (const k of Object.keys(T)) T[k] = [];
  T.property_owners = [{ property_id: ids.prop, owner_id: ids.owner, share_pct: 100 }];
  T.owners = [{ id: ids.owner, full_name: "مالك", civil_id: "1", phones: [] }];
  T.tenants = [{ id: ids.tenant, full_name: "مستأجر", civil_id: "2", phones: [], archived_at: null }];
  T.properties = [{ id: ids.prop, area: "الجابرية", property_owners: T.property_owners }];
  T.units = [{ id: ids.unit, property_id: ids.prop, active: true, label: "1", type: "apartment", sort_order: 1 }];
  T.contract_templates = [
    { id: "tpl1", type: "residential", name: "t", version: 1, preamble: "عنوان\nمقدمة", closing: "خاتمة", org_id: null, is_default: true, active: true },
  ];
  T.template_clauses = [
    { key: "rent", position: 1, body: clauseBody, condition: null, default_condition: null, optional: false, default_enabled: true },
  ];
  T.contracts = [];
}

describe("contract text edit through the real actions (in-memory fake DB)", () => {
  beforeEach(() => seed("الإيجار {{rent}} دينار."));

  it("saves a draft with an edit, reloads it, and activation freezes the edited wording", async () => {
    const { saveContractDraft, activateContract } = await import("@/server/actions/contracts");
    const final = { rent: { text: "الإيجار المتفق عليه شهريًا.", base: "الإيجار 300.000 دينار كويتي." } };
    const saved = await saveContractDraft(null, input(final));
    expect(saved.ok).toBe(true);
    // reload: what is stored is what the wizard sent
    const stored = T.contracts![0]!;
    expect((stored.clause_overrides as { final: unknown }).final).toEqual(final);
    expect(stored.status).toBe("draft");
    // the stored base no longer matches the generated text here, so activation must be refused
    const blocked = await activateContract(stored.id as string);
    expect(blocked).toEqual({ ok: false, error: "edited_text_stale" });
    expect(stored.status).toBe("draft");
  });

  it("activates when the stored base still matches, and freezes the edited text", async () => {
    const { saveContractDraft, activateContract } = await import("@/server/actions/contracts");
    const probe = await import("@/domain/templates");
    expect(probe.renderContractChecked).toBeTypeOf("function");
    // first save without an edit to learn the generated wording
    await saveContractDraft(null, input({}));
    const id = T.contracts![0]!.id as string;
    const ok0 = await activateContract(id);
    expect(ok0.ok).toBe(true);
    const base = ((T.contracts![0]!.rendered_clauses as { clauses: { text: string }[] }).clauses[0]!).text;
    // new draft with an edit whose base equals the generated text
    T.contracts = [];
    await saveContractDraft(null, input({ rent: { text: "نص معدل نهائي.", base } }));
    const id2 = T.contracts![0]!.id as string;
    const res = await activateContract(id2);
    expect(res.ok).toBe(true);
    const row = T.contracts![0]!;
    expect(row.status).toBe("active");
    expect((row.rendered_clauses as { clauses: { text: string }[] }).clauses[0]!.text).toBe("نص معدل نهائي.");
    // template untouched
    expect(T.template_clauses![0]!.body).toBe("الإيجار {{rent}} دينار.");
  });

  it("refuses to activate an edit on a clause that contains the contract number", async () => {
    seed("العقد {{contract_no}} الإيجار {{rent}}.");
    const { saveContractDraft, activateContract } = await import("@/server/actions/contracts");
    await saveContractDraft(null, input({}));
    const id = T.contracts![0]!.id as string;
    const gen = await activateContract(id);
    const base = ((T.contracts![0]!.rendered_clauses as { clauses: { text: string }[] }).clauses[0]!).text;
    expect(gen.ok).toBe(true);
    T.contracts = [];
    const previewBase = base.replace(/R-\d{4}-\d+/, "—");
    expect(previewBase).not.toBe(base);
    expect(previewBase).toContain("العقد —");
    await saveContractDraft(null, input({ rent: { text: "نص معدل", base: previewBase } }));
    const res = await activateContract(T.contracts![0]!.id as string);
    expect(res).toEqual({ ok: false, error: "edited_text_stale" });
    expect(T.contracts![0]!.status).toBe("draft");
  });
});
