import type { Units } from './types';

export const MM_PER_IN = 25.4;

function gcd(a: number, b: number): number {
  return b === 0 ? a : gcd(b, a % b);
}

/** Format a millimetre value for display. Inches use fractions to 1/16". */
export function formatLength(mm: number, units: Units, opts: { suffix?: boolean } = {}): string {
  const suffix = opts.suffix ?? true;
  if (units === 'mm') {
    const r = Math.round(mm * 10) / 10;
    return `${Number.isInteger(r) ? r : r.toFixed(1)}${suffix ? ' mm' : ''}`;
  }
  const negative = mm < 0;
  const inches = Math.abs(mm) / MM_PER_IN;
  let whole = Math.floor(inches);
  let sixteenths = Math.round((inches - whole) * 16);
  if (sixteenths === 16) {
    whole += 1;
    sixteenths = 0;
  }
  let out = '';
  if (sixteenths === 0) out = `${whole}`;
  else {
    const g = gcd(sixteenths, 16);
    const frac = `${sixteenths / g}/${16 / g}`;
    out = whole ? `${whole} ${frac}` : frac;
  }
  return `${negative ? '-' : ''}${out}${suffix ? '"' : ''}`;
}

/**
 * Parse user input to millimetres. Accepts:
 *  "89", "89mm", "8.9cm", "3.5in", "3.5\"", "3 1/2\"", "3-1/2in", "1/2", "2ft", "2'"
 * Bare numbers are interpreted in `units`. Returns null if unparseable.
 */
export function parseLength(input: string, units: Units): number | null {
  let s = input.trim().toLowerCase();
  if (!s) return null;
  let unit: 'mm' | 'cm' | 'in' | 'ft' | null = null;
  const unitMatch = s.match(/(mm|cm|in|inch|inches|"|ft|feet|')$/);
  if (unitMatch) {
    const u = unitMatch[1];
    unit = u === 'mm' ? 'mm' : u === 'cm' ? 'cm' : u === 'ft' || u === 'feet' || u === "'" ? 'ft' : 'in';
    s = s.slice(0, s.length - u.length).trim();
  }
  // whole + fraction: "3 1/2" or "3-1/2"
  let value: number | null = null;
  const mixed = s.match(/^(-?\d+(?:\.\d+)?)[\s-]+(\d+)\/(\d+)$/);
  const frac = s.match(/^(-?\d+)\/(\d+)$/);
  if (mixed) {
    const d = Number(mixed[3]);
    if (d === 0) return null;
    value = Number(mixed[1]) + Number(mixed[2]) / d;
  } else if (frac) {
    const d = Number(frac[2]);
    if (d === 0) return null;
    value = Number(frac[1]) / d;
  } else if (/^-?\d*\.?\d+$/.test(s)) {
    value = Number(s);
  }
  if (value === null || !Number.isFinite(value)) return null;
  const u = unit ?? units;
  switch (u) {
    case 'mm':
      return value;
    case 'cm':
      return value * 10;
    case 'in':
      return value * MM_PER_IN;
    case 'ft':
      return value * MM_PER_IN * 12;
  }
}
