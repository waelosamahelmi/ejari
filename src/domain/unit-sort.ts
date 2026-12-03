/**
 * Natural ordering for unit labels, so every screen, statement and print lists
 * units the way a person reads them: 1, 2, … 10, 11, then prefixed units such
 * as «شقة 3» or «محل 1» grouped by their prefix. Handles Arabic-Indic (٠-٩)
 * and Eastern Arabic-Indic (۰-۹) digits, numeric suffixes ("1A"), and mixed
 * labels. Labels without any number (e.g. «السطح») keep their stored
 * sort_order rather than being alphabetized.
 */

const ARABIC_INDIC = "٠١٢٣٤٥٦٧٨٩";
const EXTENDED_ARABIC_INDIC = "۰۱۲۳۴۵۶۷۸۹";

/** Convert Arabic-Indic and Eastern Arabic-Indic digits to Western digits. */
export function normalizeDigits(s: string): string {
  return s.replace(/[٠-٩۰-۹]/g, (ch) => {
    const i = ARABIC_INDIC.indexOf(ch);
    return String(i >= 0 ? i : EXTENDED_ARABIC_INDIC.indexOf(ch));
  });
}

/** Whether the label carries a number (in any digit script) to order by. */
export function hasNumericPart(label: string): boolean {
  return /\d/.test(normalizeDigits(label));
}

type Chunk = { kind: "num"; value: number } | { kind: "text"; value: string };

function chunks(label: string): Chunk[] {
  const out: Chunk[] = [];
  for (const m of normalizeDigits(label).matchAll(/\d+|[^\d]+/g)) {
    const raw = m[0];
    if (/^\d+$/.test(raw)) {
      out.push({ kind: "num", value: Number(raw) });
    } else {
      const value = raw.replace(/\s+/g, " ").trim();
      if (value) out.push({ kind: "text", value });
    }
  }
  return out;
}

/**
 * Compare two unit labels naturally: numeric chunks numerically, text chunks
 * by Arabic collation, a numeric chunk before a text chunk (so bare «7» comes
 * before «شقة 7» and «محل 1»), and a shorter label before a longer one
 * («1» before «1A»).
 */
export function compareUnitLabels(a: string, b: string): number {
  const ca = chunks(a);
  const cb = chunks(b);
  const n = Math.min(ca.length, cb.length);
  for (let i = 0; i < n; i++) {
    const x = ca[i]!;
    const y = cb[i]!;
    if (x.kind === "num" || y.kind === "num") {
      if (x.kind !== y.kind) return x.kind === "num" ? -1 : 1;
      if (x.value !== y.value) return (x.value as number) - (y.value as number);
      continue;
    }
    const c = (x.value as string).localeCompare(y.value as string, "ar");
    if (c !== 0) return c;
  }
  return ca.length - cb.length;
}

/**
 * Natural unit order with the stored sortOrder as tiebreaker. When either
 * label has no number (e.g. «السطح» vs «محل») the stored order decides, so
 * physically ordered units are never alphabetized.
 */
export function compareUnits<T extends { label: string; sortOrder?: number | null }>(
  a: T,
  b: T,
): number {
  // «شقة» units (e.g. «شقة 1») come first, before bare-numbered units and «محل».
  if (hasNumericPart(a.label) && hasNumericPart(b.label)) {
    const apt = (l: string) => (/^\s*شقة/.test(l) ? 0 : 1);
    const d = apt(a.label) - apt(b.label);
    if (d !== 0) return d;
  }
  const stored = (a.sortOrder ?? 0) - (b.sortOrder ?? 0);
  if (hasNumericPart(a.label) && hasNumericPart(b.label)) {
    return compareUnitLabels(a.label, b.label) || stored;
  }
  return stored || compareUnitLabels(a.label, b.label);
}
