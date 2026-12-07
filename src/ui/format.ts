import type { Range } from '../contracts';

export function formatNumber(value: number, digits = 1): string {
  return new Intl.NumberFormat('en', { maximumFractionDigits: digits }).format(value);
}

export function formatRange(value: Range | null | undefined, unit = '', digits = 1): string {
  if (!value) return '—';
  const low = formatNumber(value.min, digits);
  const high = formatNumber(value.max, digits);
  return `${low === high ? low : `${low}–${high}`}${unit ? ` ${unit}` : ''}`;
}
