"use client";
import { ClearanceActions } from "@/components/domain/contracts/clearance-actions";
import { DiscountSheet } from "@/components/domain/contracts/discount-sheet";
import dynamic from "next/dynamic";
import { useEffect, useRef, useState } from "react";
import {
  BadgePercent,
  BellRing,
  CalendarClock,
  Copy,
  FileCheck2,
  FileText,
  Flag,
  PlusCircle,
  Printer,
  ReceiptText,
  RefreshCw,
  TrendingUp,
  Trash2,
  Upload,
  XOctagon,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import type { ColumnDef } from "@tanstack/react-table";
import { Link, useRouter } from "@/i18n/navigation";
import { LargeTitleHeader } from "@/components/shell/large-title-header";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { ContractStatusPill, PeriodStatusPill } from "@/components/ui/chip";
import { DataTable } from "@/components/ui/data-table";
import { GroupedSection, ListRow } from "@/components/ui/grouped-list";
import { Toggle } from "@/components/ui/toggle";
import { IconTile } from "@/components/ui/icon-tile";
import { Sheet } from "@/components/ui/sheet";
import { AlertDialog } from "@/components/ui/dialog";
import { Field, Input, Textarea } from "@/components/ui/input";
import { DatePicker } from "@/components/ui/date-picker";
import { MoneyInput } from "@/components/ui/money-input";
import { Skeleton } from "@/components/ui/skeleton";
import { useMoney } from "@/components/shell/prefs-context";
import { useAction } from "@/hooks/use-action";
import {
  duplicateContract,
  endContract,
  quoteTermination,
  listTerminationVoidCandidates,
  recordNotice,
  renewContract,
  reviseRent,
  addSecurityDeposit,
  cancelSecurityDeposit,
  checkContractDelete,
  deleteContract,
  type ContractDeleteCheck,
  terminateContract,
  uploadSignedContract,
  type TerminationQuote,
} from "@/server/actions/contracts";
import { addDays, addMonths, formatDate, formatPeriod } from "@/domain/dates";
import { allowedActions, expectedMoveOut } from "@/domain/contracts";
import { canCancelSecurityDeposit } from "@/domain/deposit-cancel";
import { tafqeetDuration, durationEN } from "@/domain/tafqeet";
import { cn } from "@/lib/utils";
import type { ChargeKind, ContractStatus, ContractType, PeriodStatus } from "@/domain/types";

// Sheets are code-split: they load after hydration instead of with the page.
const AdjustmentSheet = dynamic(
  () => import("@/components/domain/payments/adjustment-sheet").then((m) => m.AdjustmentSheet),
  { ssr: false },
);
const ManualChargeSheet = dynamic(
  () => import("@/components/domain/payments/adjustment-sheet").then((m) => m.ManualChargeSheet),
  { ssr: false },
);

interface ScheduleRow {
  period: string;
  dueDate: string;
  kinds: ChargeKind[];
  amountFils: number;
  waivedFils: number;
  paidFils: number;
  status: PeriodStatus;
}

export interface ContractDetail {
  id: string;
  contractNo: string;
  type: ContractType;
  status: ContractStatus;
  tenantId: string;
  tenantName: string;
  tenantPhone: string | null;
  propertyId: string;
  propertyName: string;
  units: { id: string; label: string }[];
  contractDate: string;
  startDate: string;
  firstCollectionDate: string;
  endDate: string;
  termMonths: number;
  autoRenew: boolean;
  renewalTermMonths: number | null;
  monthlyRentFils: number;
  baseRentFils?: number;
  freeMonths: number;
  noticePeriodMonths: number;
  securityDepositFils: number;
  depositStatus: string;
  noticeDate: string | null;
  expectedMoveOut: string | null;
  moveOutDate: string | null;
  terminationReason: string | null;
  createdAt: string;
  activatedAt: string | null;
  signedUrl: string | null;
  revisions: {
    effectiveFrom: string;
    monthlyRentFils: number;
    reason: string | null;
    createdAt: string;
  }[];
  renewedTo: { id: string; contract_no: string } | null;
  renewedFrom: { id: string; contract_no: string } | null;
  suggestedPenaltyToday: number;
}

type SheetKind = "notice" | "revise" | "deposit" | "renew" | "terminate" | null;

export function ContractDetailView({
  today,
  contract: c,
  schedule,
  balance,
  payments,
  canManage,
  paymentAction,
}: {
  today: string;
  contract: ContractDetail;
  schedule: ScheduleRow[];
  balance: { arrearsFils: number; creditFils: number; paidFils: number; chargedFils: number };
  payments: { date: string; amountFils: number; receiptNo: string | null }[];
  canManage: boolean;
  canPay: boolean;
  paymentAction?: React.ReactNode;
}) {
  const t = useTranslations("contracts");
  const tc = useTranslations("common");
  const tEnum = useTranslations("enums");
  const tp = useTranslations("payments");
  const locale = useLocale() as "ar" | "en";
  const money = useMoney();
  const router = useRouter();
  const { exec, pending } = useAction();
  const [clearancePrompt, setClearancePrompt] = useState<string | null>(null);
  const [sheet, setSheet] = useState<SheetKind>(null);
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [adjust, setAdjust] = useState(false);
  const [manual, setManual] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const actions = canManage ? allowedActions(c.status) : [];

  // sheet state
  const [noticeDate, setNoticeDate] = useState(today);
  const [moveOutExp, setMoveOutExp] = useState(expectedMoveOut(today, c.noticePeriodMonths));
  const [revFrom, setRevFrom] = useState(addMonths(today.slice(0, 8) + "01", 1));
  const [revAmount, setRevAmount] = useState<number | null>(c.monthlyRentFils);
  const [revReason, setRevReason] = useState("");
  useEffect(() => {
    if (sheet !== "revise") return;
    const latest = [...c.revisions]
      .filter((r) => r.effectiveFrom <= revFrom)
      .sort(
        (a, b) =>
          a.effectiveFrom.localeCompare(b.effectiveFrom) || a.createdAt.localeCompare(b.createdAt),
      )
      .at(-1);
    setRevAmount(latest?.monthlyRentFils ?? c.baseRentFils ?? c.monthlyRentFils);
  }, [sheet, revFrom, c.revisions, c.monthlyRentFils, c.baseRentFils]);

  const [depAmount, setDepAmount] = useState<number | null>(null);
  const [delOpen, setDelOpen] = useState(false);
  const [delCheck, setDelCheck] = useState<ContractDeleteCheck | null>(null);
  const [delError, setDelError] = useState(false);
  const [delReason, setDelReason] = useState("");
  const [delNo, setDelNo] = useState("");
  const [delSure, setDelSure] = useState(false);
  const [depCancel, setDepCancel] = useState(false);
  const [depCancelReason, setDepCancelReason] = useState("");
  const [renTerm, setRenTerm] = useState(c.renewalTermMonths ?? c.termMonths);
  const [renRent, setRenRent] = useState<number | null>(c.monthlyRentFils);
  const [moveOut, setMoveOut] = useState(c.expectedMoveOut ?? today);
  const [reason, setReason] = useState("");
  const [penalty, setPenalty] = useState<number | null>(null);
  const [quoteError, setQuoteError] = useState(false);
  const [quoteAttempt, setQuoteAttempt] = useState(0);
  const [reasonTouched, setReasonTouched] = useState(false);
  const [quote, setQuote] = useState<TerminationQuote | null>(null);
  type VoidCands = Extract<
    Awaited<ReturnType<typeof listTerminationVoidCandidates>>,
    { ok: true }
  >["data"];
  const [voidCands, setVoidCands] = useState<VoidCands | null>(null);
  const [voidOn, setVoidOn] = useState(false);
  const [voidConfirmed, setVoidConfirmed] = useState(false);
  useEffect(() => {
    if (sheet !== "terminate") return;
    setVoidOn(false);
    setVoidConfirmed(false);
    let cancelled = false;
    void listTerminationVoidCandidates(c.id)
      .then((r) => {
        if (!cancelled && r.ok) setVoidCands(r.data);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [sheet, c.id]);
  const [dueCands, setDueCands] = useState<VoidCands["dues"]>([]);
  const [dueOn, setDueOn] = useState(false);
  const [dueConfirmed, setDueConfirmed] = useState(false);
  useEffect(() => {
    if (sheet !== "terminate") return;
    setDueOn(false);
    setDueConfirmed(false);
    let cancelled = false;
    void listTerminationVoidCandidates(c.id, moveOut)
      .then((r) => {
        if (!cancelled && r.ok) setDueCands(r.data.dues);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [sheet, c.id, moveOut]);
  const dueTotal = dueCands.reduce((a, d) => a + d.amountFils, 0);
  const voidCount = voidCands ? voidCands.payments.length + voidCands.receipts.length : 0;
  const voidTotal = voidCands
    ? voidCands.payments.reduce((a, p) => a + p.amountFils, 0) +
      voidCands.receipts.reduce((a, r) => a + r.amountFils, 0)
    : 0;

  useEffect(() => {
    if (sheet !== "terminate") return;
    let cancelled = false;
    setQuote(null);
    setQuoteError(false);
    void quoteTermination(c.id, moveOut, penalty ?? undefined)
      .then((r) => {
        if (cancelled) return;
        if (r.ok) {
          setQuote(r.data);
          setPenalty((p) => (p === null ? r.data.penaltyFils : p));
        } else {
          setQuoteError(true);
        }
      })
      .catch(() => {
        if (!cancelled) setQuoteError(true);
      });
    return () => {
      cancelled = true;
    };
  }, [sheet, moveOut, penalty, c.id, quoteAttempt]);

  const dur = (m: number) => (locale === "ar" ? tafqeetDuration(m) : durationEN(m));

  const columns: ColumnDef<ScheduleRow, unknown>[] = [
    {
      accessorKey: "period",
      header: t("detail.period"),
      cell: (x) => formatPeriod(x.row.original.period, locale),
    },
    {
      accessorKey: "dueDate",
      header: tc("labels.date"),
      cell: (x) => <span className="num">{formatDate(x.row.original.dueDate)}</span>,
    },
    {
      id: "kinds",
      header: tc("labels.type"),
      enableSorting: false,
      cell: (x) => (
        <span className="text-label-2 text-[14px]">
          {x.row.original.kinds.map((k) => tEnum(`chargeKind.${k}`)).join(" + ")}
        </span>
      ),
    },
    {
      accessorKey: "amountFils",
      header: tc("labels.amount"),
      meta: { numeric: true },
      cell: (x) =>
        x.row.original.kinds.includes("free") ? (
          <span className="text-teal-text">{money(x.row.original.waivedFils)}</span>
        ) : (
          money(x.row.original.amountFils)
        ),
    },
    {
      accessorKey: "paidFils",
      header: t("detail.paid"),
      meta: { numeric: true },
      cell: (x) => money(x.row.original.paidFils),
    },
    {
      accessorKey: "status",
      header: tc("labels.status"),
      cell: (x) => <PeriodStatusPill status={x.row.original.status} />,
    },
  ];

  const events: { date: string; label: string; tone: string }[] = [
    { date: c.createdAt.slice(0, 10), label: t("detail.events.created"), tone: "bg-gray" },
    ...(c.activatedAt
      ? [
          {
            date: c.activatedAt.slice(0, 10),
            label: t("detail.events.activated"),
            tone: "bg-green",
          },
        ]
      : []),
    ...(c.noticeDate
      ? [{ date: c.noticeDate, label: t("detail.events.notice"), tone: "bg-orange" }]
      : []),
    ...c.revisions.map((r) => ({
      date: r.effectiveFrom,
      label: t("detail.events.revision", { amount: money(r.monthlyRentFils) }),
      tone: "bg-indigo",
    })),
    ...payments.map((p) => ({
      date: p.date,
      label:
        t("detail.events.payment", { amount: money(p.amountFils) }) +
        (p.receiptNo ? ` · #${p.receiptNo}` : ""),
      tone: "bg-green",
    })),
    ...(c.renewedTo
      ? [{ date: addDays(c.endDate, 1), label: t("detail.events.renewed"), tone: "bg-indigo" }]
      : []),
    ...(c.status === "terminated" && c.moveOutDate
      ? [{ date: c.moveOutDate, label: t("detail.events.terminated"), tone: "bg-red" }]
      : []),
  ].sort((a, b) => b.date.localeCompare(a.date));

  return (
    <>
      <LargeTitleHeader
        title={<span className="num">{c.contractNo}</span>}
        subtitle={`${c.tenantName} · ${c.propertyName} · ${c.units.map((u) => u.label).join(", ")}`}
        back={{ href: "/contracts", label: t("title") }}
        actions={
          <div className="flex gap-2">
            {c.securityDepositFils > 0 && (
              <Button
                asChild
                variant="secondary"
                size="icon"
                aria-label={t("actions.depositReceipt")}
                title={t("actions.depositReceipt")}
              >
                <a href={`/print/deposit-receipt/${c.id}?lang=ar`} target="_blank" rel="noreferrer">
                  <ReceiptText />
                </a>
              </Button>
            )}
            <Button asChild variant="secondary" size="icon" aria-label={t("actions.word")}>
              <a href={`/api/export/contract/${c.id}`} download>
                <FileText />
              </a>
            </Button>
            <Button asChild variant="secondary" size="icon" aria-label={t("actions.print")}>
              <a href={`/print/contract/${c.id}?lang=ar`} target="_blank" rel="noreferrer">
                <Printer />
              </a>
            </Button>
          </div>
        }
      >
        <div className="flex flex-wrap items-center gap-2">
          <ContractStatusPill status={c.status} />
          <span className="bg-inset text-label-2 rounded-full px-2.5 py-0.5 text-[12px] font-semibold">
            {tEnum(`contractType.${c.type}`)}
          </span>
        </div>
      </LargeTitleHeader>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="min-w-0 space-y-5">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            {[
              [t("detail.rent"), money(c.monthlyRentFils), ""],
              [
                t("detail.arrears"),
                money(balance.arrearsFils),
                balance.arrearsFils > 0 ? "text-red-text" : "",
              ],
              [
                t("detail.credit"),
                money(balance.creditFils),
                balance.creditFils > 0 ? "text-indigo-text" : "",
              ],
              [t("detail.paid"), money(balance.paidFils), ""],
            ].map(([label, value, cls]) => (
              <Card key={label} className="p-4">
                <div className="text-label-2 text-[13px]">{label}</div>
                <div className={cn("num mt-1 text-[20px] font-semibold", cls)}>{value}</div>
              </Card>
            ))}
          </div>
          {paymentAction && <div className="flex justify-end">{paymentAction}</div>}
          <section>
            <h2 className="mb-3 text-[20px] font-semibold">{t("detail.schedule")}</h2>
            <DataTable
              data={schedule}
              columns={columns}
              maxHeight="60vh"
              initialSorting={[{ id: "period", desc: false }]}
              rowClassName={(r) =>
                r.period.slice(0, 7) === today.slice(0, 7)
                  ? "bg-[color-mix(in_srgb,var(--brand-gulf)_5%,transparent)]"
                  : undefined
              }
            />
          </section>
        </div>

        <div className="space-y-5">
          <GroupedSection>
            <ListRow
              LinkComponent={Link}
              href={`/tenants/${c.tenantId}`}
              title={tc("labels.tenant")}
              trailing={c.tenantName}
              chevron
            />
            <ListRow
              LinkComponent={Link}
              href={`/properties/${c.propertyId}`}
              title={tc("labels.property")}
              trailing={c.propertyName}
              chevron
            />
            {c.units.map((u) => (
              <ListRow
                key={u.id}
                LinkComponent={Link}
                href={`/units/${u.id}`}
                title={tc("labels.unit")}
                trailing={u.label}
                chevron
              />
            ))}
            <ListRow
              title={t("detail.term")}
              trailing={<span>{dur(c.termMonths)}</span>}
              subtitle={
                <span className="num">
                  {formatDate(c.startDate)} – {formatDate(c.moveOutDate ?? c.endDate)}
                </span>
              }
            />
            {c.firstCollectionDate !== c.startDate && (
              <ListRow
                title={t("detail.grace")}
                trailing={<span className="num">{formatDate(c.firstCollectionDate)}</span>}
              />
            )}
            {c.securityDepositFils > 0 && (
              <ListRow
                title={t("detail.deposit")}
                trailing={<span className="num">{money(c.securityDepositFils)}</span>}
                subtitle={tEnum(`depositStatus.${c.depositStatus}` as "depositStatus.held")}
              />
            )}
            {c.noticeDate && (
              <ListRow
                title={t("detail.noticeDate")}
                trailing={<span className="num">{formatDate(c.noticeDate)}</span>}
                subtitle={
                  c.expectedMoveOut
                    ? `${t("detail.expectedMoveOut")}: ${formatDate(c.expectedMoveOut)}`
                    : undefined
                }
              />
            )}
            {c.moveOutDate && (
              <ListRow
                title={t("detail.moveOut")}
                trailing={<span className="num">{formatDate(c.moveOutDate)}</span>}
                subtitle={c.terminationReason ?? undefined}
              />
            )}
            {c.renewedFrom && (
              <ListRow
                LinkComponent={Link}
                href={`/contracts/${c.renewedFrom.id}`}
                title={t("detail.renewedFrom")}
                trailing={<span className="num">{c.renewedFrom.contract_no}</span>}
                chevron
              />
            )}
            {c.renewedTo && (
              <ListRow
                LinkComponent={Link}
                href={`/contracts/${c.renewedTo.id}`}
                title={t("detail.renewedTo")}
                trailing={<span className="num">{c.renewedTo.contract_no}</span>}
                chevron
              />
            )}
          </GroupedSection>

          <GroupedSection header={t("detail.signed")}>
            {c.signedUrl ? (
              <ListRow
                leading={
                  <IconTile tone="green">
                    <FileCheck2 />
                  </IconTile>
                }
                title={t("detail.signed")}
                href={c.signedUrl}
                LinkComponent={(p: React.ComponentProps<"a">) => (
                  <a {...p} target="_blank" rel="noreferrer" />
                )}
                chevron
              />
            ) : (
              <ListRow
                leading={
                  <IconTile tone="soft">
                    <FileText />
                  </IconTile>
                }
                title={t("detail.notSigned")}
              />
            )}
            {canManage && (
              <ListRow
                leading={
                  <IconTile tone="gulf">
                    <Upload />
                  </IconTile>
                }
                title={t("actions.upload")}
                onClick={() => fileRef.current?.click()}
              />
            )}
          </GroupedSection>
          <input
            ref={fileRef}
            type="file"
            hidden
            accept="image/*,application/pdf"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (!f) return;
              const fd = new FormData();
              fd.set("file", f);
              await exec(() => uploadSignedContract(c.id, fd), {
                success: t("uploaded"),
                onSuccess: () => router.refresh(),
              });
            }}
          />

          {actions.length > 0 && (
            <GroupedSection header={tc("labels.actions")}>
              {actions.includes("record_notice") && (
                <ListRow
                  leading={
                    <IconTile tone="orange">
                      <BellRing />
                    </IconTile>
                  }
                  title={t("actions.notice")}
                  onClick={() => setSheet("notice")}
                  chevron
                />
              )}
              {actions.includes("revise_rent") && (
                <ListRow
                  leading={
                    <IconTile tone="indigo">
                      <TrendingUp />
                    </IconTile>
                  }
                  title={t("actions.revise")}
                  onClick={() => setSheet("revise")}
                  chevron
                />
              )}
              {actions.includes("add_deposit") && c.securityDepositFils <= 0 && (
                <ListRow
                  leading={
                    <IconTile tone="green">
                      <ReceiptText />
                    </IconTile>
                  }
                  title={t("actions.addDeposit")}
                  onClick={() => setSheet("deposit")}
                  chevron
                />
              )}
              {actions.includes("add_deposit") &&
                canCancelSecurityDeposit({
                  status: c.status,
                  securityDepositFils: c.securityDepositFils,
                  depositStatus: c.depositStatus,
                }) && (
                  <ListRow
                    leading={<XOctagon className="text-red-text size-5" />}
                    title={t("actions.cancelDeposit")}
                    destructive
                    onClick={() => setDepCancel(true)}
                  />
                )}
              {actions.includes("renew") && (
                <ListRow
                  leading={
                    <IconTile tone="teal">
                      <RefreshCw />
                    </IconTile>
                  }
                  title={t("actions.renew")}
                  onClick={() => setSheet("renew")}
                  chevron
                />
              )}
              {actions.includes("end") && c.endDate <= today && (
                <ListRow
                  leading={
                    <IconTile tone="gray">
                      <Flag />
                    </IconTile>
                  }
                  title={t("actions.end")}
                  onClick={() => setConfirmEnd(true)}
                  chevron
                />
              )}
              <ListRow
                leading={
                  <IconTile tone="green">
                    <BadgePercent />
                  </IconTile>
                }
                title={tp("adjust.title")}
                onClick={() => setAdjust(true)}
                chevron
              />
              <ListRow
                leading={
                  <IconTile tone="orange">
                    <PlusCircle />
                  </IconTile>
                }
                title={tEnum("chargeKind.maintenance_recharge")}
                onClick={() => setManual(true)}
                chevron
              />
              <ListRow
                leading={
                  <IconTile tone="soft">
                    <Copy />
                  </IconTile>
                }
                title={t("actions.duplicate")}
                onClick={() =>
                  exec(() => duplicateContract(c.id), {
                    success: t("duplicated"),
                    onSuccess: (id) => router.push(`/contracts/new?draft=${id}`),
                  })
                }
              />
              {canManage && c.status !== "draft" && (
                <ListRow
                  leading={<Trash2 className="text-red-text size-5" />}
                  title={t("actions.delete")}
                  destructive
                  onClick={() => {
                    setDelCheck(null);
                    setDelError(false);
                    setDelReason("");
                    setDelNo("");
                    setDelSure(false);
                    setDelOpen(true);
                    void checkContractDelete(c.id).then((r) => {
                      if (r.ok) setDelCheck(r.data);
                      else setDelError(true);
                    });
                  }}
                />
              )}
              {actions.includes("terminate") && (
                <ListRow
                  leading={
                    <IconTile tone="red">
                      <XOctagon />
                    </IconTile>
                  }
                  title={t("actions.terminate")}
                  destructive
                  onClick={() => setSheet("terminate")}
                />
              )}
            </GroupedSection>
          )}

          <section>
            <h3 className="text-label-2 px-5 pb-2 text-[13px] font-medium">
              {t("detail.timeline")}
            </h3>
            <Card className="p-5">
              <ol className="border-separator relative space-y-4 border-s-2 ps-5">
                {events.map((e, i) => (
                  <li key={i} className="relative">
                    <span
                      className={cn(
                        "absolute -start-[27px] top-1.5 size-3 rounded-full ring-4 ring-[var(--bg-elevated)]",
                        e.tone,
                      )}
                    />
                    <div className="text-[15px]">{e.label}</div>
                    <div className="text-label-2 num text-[12px]">{formatDate(e.date)}</div>
                  </li>
                ))}
              </ol>
            </Card>
          </section>
        </div>
      </div>

      <Sheet
        open={sheet === "notice"}
        onOpenChange={(o) => !o && setSheet(null)}
        title={t("notice.title")}
        footer={
          <Button
            block
            size="lg"
            loading={pending}
            onClick={() =>
              exec(() => recordNotice(c.id, { noticeDate, expectedMoveOut: moveOutExp }), {
                success: t("notice.saved"),
                onSuccess: () => {
                  setSheet(null);
                  router.refresh();
                },
              })
            }
          >
            {tc("actions.save")}
          </Button>
        }
      >
        <div className="space-y-4">
          <Field label={t("notice.date")} htmlFor="n-date">
            <DatePicker
              id="n-date"
              value={noticeDate}
              onChange={(d) => {
                if (d) {
                  setNoticeDate(d);
                  setMoveOutExp(expectedMoveOut(d, c.noticePeriodMonths));
                }
              }}
            />
          </Field>
          <Field label={t("notice.moveOut")} htmlFor="n-out">
            <DatePicker id="n-out" value={moveOutExp} onChange={(d) => d && setMoveOutExp(d)} />
          </Field>
        </div>
      </Sheet>

      <Sheet
        open={sheet === "revise"}
        onOpenChange={(o) => !o && setSheet(null)}
        title={t("revise.title")}
        footer={
          <Button
            block
            size="lg"
            loading={pending}
            disabled={!revAmount}
            onClick={() =>
              exec(
                () =>
                  reviseRent(c.id, {
                    effectiveFrom: revFrom,
                    monthlyRentFils: revAmount ?? 0,
                    reason: revReason,
                  }),
                {
                  success: t("revise.saved"),
                  onSuccess: () => {
                    setSheet(null);
                    router.refresh();
                  },
                },
              )
            }
          >
            {tc("actions.save")}
          </Button>
        }
      >
        <div className="space-y-4">
          <Field label={t("revise.from")} htmlFor="r-from">
            <DatePicker id="r-from" value={revFrom} onChange={(d) => d && setRevFrom(d)} />
          </Field>
          <Field label={t("revise.amount")} htmlFor="r-amt">
            <MoneyInput id="r-amt" value={revAmount} onChange={setRevAmount} size="lg" />
          </Field>
          <Field label={t("revise.reason")} htmlFor="r-reason">
            <Input id="r-reason" value={revReason} onChange={(e) => setRevReason(e.target.value)} />
          </Field>
        </div>
      </Sheet>

      <Sheet
        open={sheet === "deposit"}
        onOpenChange={(o) => !o && setSheet(null)}
        title={t("addDeposit.title")}
        footer={
          <Button
            block
            size="lg"
            loading={pending}
            disabled={!depAmount}
            onClick={() =>
              exec(() => addSecurityDeposit(c.id, { depositFils: depAmount ?? 0 }), {
                success: t("addDeposit.saved"),
                onSuccess: () => {
                  setSheet(null);
                  router.refresh();
                },
              })
            }
          >
            {tc("actions.save")}
          </Button>
        }
      >
        <div className="space-y-4">
          <Field label={t("addDeposit.amount")} htmlFor="d-amt">
            <MoneyInput id="d-amt" value={depAmount} onChange={setDepAmount} size="lg" />
          </Field>
        </div>
      </Sheet>

      <AlertDialog
        open={delOpen}
        onOpenChange={setDelOpen}
        title={
          delCheck && delCheck.blockers.length
            ? t("deleteContract.blockedTitle")
            : t("deleteContract.title")
        }
        description={
          delCheck && !delCheck.blockers.length
            ? t("deleteContract.intro", { no: delCheck.contractNo })
            : undefined
        }
        confirmLabel={t("deleteContract.confirm")}
        cancelLabel={tc("actions.cancel")}
        destructive
        loading={pending}
        confirmDisabled={
          !delCheck ||
          delCheck.blockers.length > 0 ||
          !delReason.trim() ||
          delNo.trim() !== delCheck.contractNo ||
          !delSure
        }
        onConfirm={() =>
          exec(() => deleteContract(c.id, { reason: delReason, confirmNo: delNo }), {
            success: t("deleteContract.done"),
            onSuccess: () => {
              setDelOpen(false);
              router.push("/contracts");
              router.refresh();
            },
          })
        }
      >
        {!delCheck && !delError && <p className="text-[14px]">{t("deleteContract.checking")}</p>}
        {delError && <p className="text-[14px]">{t("deleteContract.checkFailed")}</p>}
        {delCheck && delCheck.blockers.length > 0 && (
          <div className="space-y-2 text-[14px]">
            <p>{t("deleteContract.blockedIntro")}</p>
            <ul className="list-disc space-y-1 ps-5">
              {delCheck.blockers.map((b) => (
                <li key={b}>{t(`deleteContract.blockers.${b}`)}</li>
              ))}
            </ul>
          </div>
        )}
        {delCheck && delCheck.blockers.length === 0 && (
          <div className="space-y-3 text-[14px]">
            <p className="font-semibold">{t("deleteContract.wipeTitle")}</p>
            <ul className="list-disc space-y-1 ps-5">
              {delCheck.wipe.payments > 0 && (
                <li>
                  {t("deleteContract.wipe.payments", {
                    count: delCheck.wipe.payments,
                    amount: money(delCheck.wipe.paymentsFils),
                  })}
                </li>
              )}
              {delCheck.wipe.collectionReceipts > 0 && (
                <li>
                  {t("deleteContract.wipe.receipts", {
                    count: delCheck.wipe.collectionReceipts,
                    amount: money(delCheck.wipe.receiptsFils),
                  })}
                </li>
              )}
              {delCheck.wipe.securityDepositFils > 0 && (
                <li>
                  {t("deleteContract.wipe.deposit", {
                    amount: money(delCheck.wipe.securityDepositFils),
                  })}
                </li>
              )}
              {delCheck.wipe.discounts > 0 && (
                <li>{t("deleteContract.wipe.discounts", { count: delCheck.wipe.discounts })}</li>
              )}
              {delCheck.wipe.manualCharges > 0 && (
                <li>
                  {t("deleteContract.wipe.manualCharges", { count: delCheck.wipe.manualCharges })}
                </li>
              )}
              {delCheck.wipe.clearances > 0 && <li>{t("deleteContract.wipe.clearance")}</li>}
              <li>{t("deleteContract.wipe.charges", { count: delCheck.wipe.charges })}</li>
              <li>{t("deleteContract.wipe.units", { count: delCheck.wipe.units })}</li>
            </ul>
            <Textarea
              aria-label={t("deleteContract.reason")}
              placeholder={t("deleteContract.reason")}
              rows={2}
              value={delReason}
              onChange={(e) => setDelReason(e.target.value)}
            />
            <Input
              aria-label={t("deleteContract.typeNo", { no: delCheck.contractNo })}
              placeholder={t("deleteContract.typeNo", { no: delCheck.contractNo })}
              value={delNo}
              onChange={(e) => setDelNo(e.target.value)}
            />
            <label className="flex items-start gap-3">
              <input
                type="checkbox"
                className="mt-1 size-4"
                checked={delSure}
                onChange={(e) => setDelSure(e.target.checked)}
              />
              <span>{t("deleteContract.confirmBox")}</span>
            </label>
          </div>
        )}
      </AlertDialog>

      <AlertDialog
        open={depCancel}
        onOpenChange={setDepCancel}
        title={t("cancelDeposit.title")}
        description={t("cancelDeposit.confirm", { amount: money(c.securityDepositFils) })}
        confirmLabel={t("actions.cancelDeposit")}
        cancelLabel={tc("actions.cancel")}
        destructive
        loading={pending}
        confirmDisabled={!depCancelReason.trim()}
        onConfirm={() =>
          exec(() => cancelSecurityDeposit(c.id, depCancelReason), {
            success: t("cancelDeposit.done"),
            onSuccess: () => {
              setDepCancel(false);
              setDepCancelReason("");
              router.refresh();
            },
          })
        }
      >
        <Textarea
          aria-label={t("cancelDeposit.reason")}
          placeholder={t("cancelDeposit.reason")}
          rows={2}
          value={depCancelReason}
          onChange={(e) => setDepCancelReason(e.target.value)}
        />
      </AlertDialog>

      <Sheet
        open={sheet === "renew"}
        onOpenChange={(o) => !o && setSheet(null)}
        title={t("renew.title")}
        footer={
          <Button
            block
            size="lg"
            loading={pending}
            disabled={!renRent}
            onClick={() =>
              exec(
                () =>
                  renewContract(c.id, {
                    termMonths: renTerm,
                    monthlyRentFils: renRent ?? 0,
                    activate: true,
                  }),
                {
                  success: t("renew.saved"),
                  onSuccess: (id) => {
                    setSheet(null);
                    router.push(`/contracts/${id}`);
                  },
                },
              )
            }
          >
            {t("actions.renew")}
          </Button>
        }
      >
        <div className="space-y-4">
          <p className="text-label-2 text-[14px]">
            {t("renew.starts", { date: formatDate(addDays(c.endDate, 1)) })}
          </p>
          <Field label={t("renew.term")} htmlFor="rn-term">
            <Input
              id="rn-term"
              inputMode="numeric"
              className="num"
              value={renTerm}
              onChange={(e) =>
                setRenTerm(Math.max(1, Number(e.target.value.replace(/\D/g, "")) || 1))
              }
            />
          </Field>
          <p className="text-label-2 px-1 text-[13px]">{dur(renTerm)}</p>
          <Field label={t("renew.rent")} htmlFor="rn-rent">
            <MoneyInput id="rn-rent" value={renRent} onChange={setRenRent} size="lg" />
          </Field>
        </div>
      </Sheet>

      <Sheet
        open={sheet === "terminate"}
        onOpenChange={(o) => !o && setSheet(null)}
        title={t("terminate.title")}
        footer={
          <Button
            block
            size="lg"
            variant="destructive"
            loading={pending}
            disabled={
              !reason.trim() || !quote || (voidOn && !voidConfirmed) || (dueOn && !dueConfirmed)
            }
            onClick={() =>
              exec(
                () =>
                  terminateContract(c.id, {
                    moveOutDate: moveOut,
                    reason,
                    penaltyFils: penalty ?? 0,
                    ...(voidOn && voidConfirmed && voidCands
                      ? {
                          voidPaymentIds: voidCands.payments.map((p) => p.id),
                          voidReceiptIds: voidCands.receipts.map((r) => r.id),
                        }
                      : {}),
                    ...(dueOn && dueConfirmed && dueCands.length
                      ? { voidDueChargeIds: dueCands.map((d) => d.id) }
                      : {}),
                  }),
                {
                  success: t("terminate.done"),
                  onSuccess: (data) => {
                    setClearancePrompt(data.clearanceId);
                    setSheet(null);
                    router.refresh();
                  },
                },
              )
            }
          >
            {t("terminate.confirm")}
          </Button>
        }
      >
        <div className="space-y-4">
          <Field label={t("terminate.moveOut")} htmlFor="t-out">
            <DatePicker
              id="t-out"
              value={moveOut}
              min={c.startDate}
              onChange={(d) => {
                if (d) {
                  setMoveOut(d);
                  setPenalty(null);
                }
              }}
            />
          </Field>
          <Field
            label={t("terminate.reason")}
            htmlFor="t-reason"
            hint={<span id="t-reason-hint">{t("terminate.reasonHint")}</span>}
            error={reasonTouched && !reason.trim() ? t("terminate.reasonRequired") : undefined}
          >
            <Textarea
              id="t-reason"
              value={reason}
              required
              maxLength={500}
              aria-describedby="t-reason-hint"
              aria-invalid={reasonTouched && !reason.trim()}
              placeholder={t("terminate.reasonPlaceholder")}
              onBlur={() => setReasonTouched(true)}
              onChange={(e) => setReason(e.target.value)}
            />
          </Field>
          {c.freeMonths > 0 && (
            <Field label={t("terminate.penalty")} hint={t("terminate.penaltyHint")} htmlFor="t-pen">
              <MoneyInput id="t-pen" value={penalty} onChange={(v) => setPenalty(v ?? 0)} />
            </Field>
          )}
          {voidCands?.canVoid && voidCount > 0 && (
            <GroupedSection>
              <ListRow
                title={t("terminate.voidToggle")}
                subtitle={t("terminate.voidHint")}
                trailing={
                  <Toggle
                    checked={voidOn}
                    onCheckedChange={(v) => {
                      setVoidOn(v);
                      setVoidConfirmed(false);
                    }}
                    ariaLabel={t("terminate.voidToggle")}
                  />
                }
              />
              {voidOn &&
                voidCands.payments.map((p) => (
                  <ListRow
                    key={p.id}
                    title={`${t("terminate.voidPayment")} ${p.no}`}
                    subtitle={p.date}
                    trailing={<span className="num">{money(p.amountFils)}</span>}
                  />
                ))}
              {voidOn &&
                voidCands.receipts.map((r) => (
                  <ListRow
                    key={r.id}
                    title={`${t("terminate.voidPrepared")} ${r.no}`}
                    subtitle={r.period}
                    trailing={<span className="num">{money(r.amountFils)}</span>}
                  />
                ))}
              {voidOn && (
                <ListRow
                  title={t("terminate.voidTotal")}
                  trailing={
                    <span className="num text-red-text font-semibold">{money(voidTotal)}</span>
                  }
                />
              )}
              {voidOn && (
                <label className="flex items-start gap-3 px-4 py-3 text-[14px]">
                  <input
                    type="checkbox"
                    className="mt-1 size-4"
                    checked={voidConfirmed}
                    onChange={(e) => setVoidConfirmed(e.target.checked)}
                  />
                  <span>{t("terminate.voidConfirm", { count: voidCount })}</span>
                </label>
              )}
            </GroupedSection>
          )}
          {dueCands.length > 0 && (
            <GroupedSection>
              <ListRow
                title={t("terminate.dueToggle")}
                subtitle={t("terminate.dueHint")}
                trailing={
                  <Toggle
                    checked={dueOn}
                    onCheckedChange={(v) => {
                      setDueOn(v);
                      setDueConfirmed(false);
                    }}
                    ariaLabel={t("terminate.dueToggle")}
                  />
                }
              />
              {dueOn &&
                dueCands.map((d) => (
                  <ListRow
                    key={d.id}
                    title={t("terminate.dueRow")}
                    subtitle={d.period}
                    trailing={<span className="num">{money(d.amountFils)}</span>}
                  />
                ))}
              {dueOn && (
                <ListRow
                  title={t("terminate.dueTotal")}
                  trailing={
                    <span className="num text-red-text font-semibold">{money(dueTotal)}</span>
                  }
                />
              )}
              {dueOn && (
                <label className="flex items-start gap-3 px-4 py-3 text-[14px]">
                  <input
                    type="checkbox"
                    className="mt-1 size-4"
                    checked={dueConfirmed}
                    onChange={(e) => setDueConfirmed(e.target.checked)}
                  />
                  <span>{t("terminate.dueConfirm", { amount: money(dueTotal) })}</span>
                </label>
              )}
            </GroupedSection>
          )}
          {quote ? (
            <GroupedSection>
              <ListRow
                title={t("terminate.arrears")}
                trailing={<span className="num">{money(quote.arrearsFils)}</span>}
              />
              {quote.penaltyFils > 0 && (
                <ListRow
                  title={t("terminate.penalty")}
                  trailing={<span className="num">{money(quote.penaltyFils)}</span>}
                />
              )}
              {quote.depositFils > 0 && (
                <ListRow
                  title={t("terminate.deposit")}
                  trailing={<span className="num">{money(quote.depositFils)}</span>}
                />
              )}
              {quote.depositFils > 0 && (
                <ListRow
                  title={t("terminate.applied")}
                  trailing={<span className="num">{money(quote.depositAppliedFils)}</span>}
                />
              )}
              {quote.depositFils > 0 && (
                <ListRow
                  title={t("terminate.refund")}
                  trailing={<span className="num text-green-text">{money(quote.refundFils)}</span>}
                />
              )}
              <ListRow
                title={t("terminate.remaining")}
                trailing={
                  <span
                    className={cn(
                      "num font-semibold",
                      quote.remainingDueFils > 0 && "text-red-text",
                    )}
                  >
                    {money(quote.remainingDueFils)}
                  </span>
                }
              />
            </GroupedSection>
          ) : quoteError ? (
            <div role="alert" className="space-y-3">
              <p className="text-red-text">{t("terminate.quoteError")}</p>
              <Button onClick={() => setQuoteAttempt((n) => n + 1)}>{t("terminate.retry")}</Button>
            </div>
          ) : (
            <div role="status">
              <span className="sr-only">{t("terminate.loading")}</span>
              <Skeleton className="h-40" />
            </div>
          )}
          <p className="text-label-2 flex items-center gap-2 text-[13px]">
            <CalendarClock className="size-4" />
            {t("terminate.futureVoided")}
          </p>
        </div>
      </Sheet>

      {c.status === "terminated" && <ClearanceActions contractId={c.id} canIssue={canManage} />}
      <Sheet
        open={!!clearancePrompt}
        onOpenChange={(open) => {
          if (!open) setClearancePrompt(null);
        }}
        title={t("clearance.title")}
        footer={
          <div className="flex gap-3">
            <Button
              onClick={() => {
                window.open(`/print/clearance/${clearancePrompt}?lang=${locale}`, "_blank");
                setClearancePrompt(null);
              }}
            >
              {t("clearance.print")}
            </Button>
            <Button variant="secondary" onClick={() => setClearancePrompt(null)}>
              {t("clearance.later")}
            </Button>
          </div>
        }
      >
        <p>{t("clearance.saved")}</p>
      </Sheet>
      {canManage && ["active", "notice_given"].includes(c.status) && (
        <div className="my-4">
          <DiscountSheet
            contractId={c.id}
            period={today.slice(0, 7)}
            minPeriod={c.firstCollectionDate.slice(0, 7)}
            maxPeriod={c.endDate.slice(0, 7)}
            rentFils={c.monthlyRentFils}
          />
        </div>
      )}
      <AdjustmentSheet open={adjust} onOpenChange={setAdjust} contractId={c.id} />
      <ManualChargeSheet open={manual} onOpenChange={setManual} contractId={c.id} />
      <AlertDialog
        open={confirmEnd}
        onOpenChange={setConfirmEnd}
        title={t("end.confirm")}
        description={t("end.text")}
        confirmLabel={t("actions.end")}
        cancelLabel={tc("actions.cancel")}
        loading={pending}
        onConfirm={() =>
          exec(() => endContract(c.id), {
            success: t("end.done"),
            onSuccess: () => {
              setConfirmEnd(false);
              router.refresh();
            },
          })
        }
      />
    </>
  );
}
