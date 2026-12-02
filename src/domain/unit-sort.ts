/**
 * Natural ordering for unit labels, so every screen, statement and print lists
 * units the way a person reads them: 1, 2, â¦ 10, 11, then prefixed units such
 * as Â«Ø´ÙØ© 3Â» or Â«ÙØ­Ù 1Â» grouped by their prefix. Handles Arabic-Indic (Ù -Ù©)
 * and Eastern Arabic-Indic (Û°-Û¹) digits, numeric suffixes ("1A"), and mixed
 * labels. Labels without any number (e.g. Â«Ø§ÙØ³Ø·Ø­Â») keep their stored
 * sort_order rather than being alphabetized.
 */

const ARABIC_INDIC = "Ù Ù¡Ù¢Ù£Ù¤Ù¥Ù¦Ù§Ù¨Ù©";
const EXTENDED_ARABIC_INDIC = "Û°Û±Û²Û³Û´ÛµÛ¶Û·Û¸Û¹";

/** Convert Arabic-Indic and Eastern Arabic-Indic digits to Western digits. */
export function normalizeDigits(s: string): string {
  return s.replace(/[Ù -Ù©Û°-Û¹]/g, (ch) => {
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
 * by Arabic collation, a numeric chunk before a text chunk (so bare Â«7Â» comes
 * before Â«Ø´ÙØ© 7Â» and Â«ÙØ­Ù 1Â»), and a shorter label before a longer one
 * (Â«1Â» before Â«1AÂ»).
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
 * label has no number (e.g. Â«Ø§ÙØ³Ø·Ø­Â» vs Â«ÙØ­ÙÂ») the stored order decides, so
 * physically ordered units are never alphabetized.
 */
export function compareUnits<T extends { label: string; sortOrder?: number | null }>(
  a: T,
  b: T,
): number {
  const stored = (a.sortOrder ?? 0) - (b.sortOrder ?? 0);
  if (hasNumericPart(a.label) && hasNumericPart(b.label)) {
    return compareUnitLabels(a.label, b.label) || stored;
  }
  return stored || compareUnitLabels(a.label, b.label);
}
