import { beforeEach, describe, expect, it, vi } from "vitest";

const { admin, scoped, requireActionContext } = vi.hoisted(() => ({
  admin: vi.fn(),
  scoped: vi.fn(),
  requireActionContext: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ supabaseAdmin: admin }));
vi.mock("@/lib/supabase/server", () => ({ supabaseServer: scoped }));
vi.mock("@/server/actions/files", () => ({ uploadAttachment: vi.fn() }));
vi.mock("@/lib/auth", () => ({
  requireActionContext,
  ActionError: class ActionError extends Error {
    constructor(public code: string) {
      super(code);
    }
  },
}));

import { deleteContract } from "@/server/actions/contracts";

const fixture = () => ({
  contract: { id: "synthetic", contractNo: "TEST-1", status: "active" },
  payments: [{ id: "p1", contractId: "synthetic", amount: 1000 }],
  receipts: [{ id: "r1", contractId: "synthetic", paymentId: "p1" }],
  discounts: [{ id: "d1", contractId: "synthetic", amount: 100 }],
});

describe("paused non-draft contract deletion", () => {
  beforeEach(() => vi.resetAllMocks());

  it.each(["admin", "accountant"])(
    "fails closed without touching the ledger for %s",
    async (role) => {
      const ledger = fixture();
      const before = structuredClone(ledger);
      const mutation = () => {
        ledger.payments.length = 0;
        throw new Error("Unexpected write");
      };
      admin.mockImplementation(mutation);
      scoped.mockImplementation(mutation);
      requireActionContext.mockResolvedValue({ role, orgId: "synthetic-org" });
      expect(await deleteContract()).toEqual({ ok: false, error: "contract_delete_paused" });
      expect(requireActionContext).toHaveBeenCalledWith("void_payment");
      expect(admin).not.toHaveBeenCalled();
      expect(scoped).not.toHaveBeenCalled();
      expect(ledger).toEqual(before);
    },
  );

  it("does not relax existing authorization", async () => {
    requireActionContext.mockResolvedValue({ role: "viewer", orgId: "synthetic-org" });
    expect(await deleteContract()).toEqual({ ok: false, error: "forbidden" });
    expect(admin).not.toHaveBeenCalled();
    expect(scoped).not.toHaveBeenCalled();
  });
});
