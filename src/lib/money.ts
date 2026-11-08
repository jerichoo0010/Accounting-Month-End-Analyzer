import type { Cents } from './types';

/** Money is stored as integer cents. These helpers keep arithmetic safe. */

export function dollarsToCents(dollars: number | string): Cents {
  const n = typeof dollars === 'string' ? parseFloat(dollars) : dollars;
  if (!isFinite(n)) return 0;
  return Math.round(n * 100);
}

export function centsToDollars(cents: Cents): number {
  return cents / 100;
}

export function formatMoney(cents: Cents, currency = 'USD'): string {
  const dollars = centsToDollars(cents);
  const sign = dollars < 0 ? '-' : '';
  const abs = Math.abs(dollars);
  const formatted = abs.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  const symbol = currencySymbol(currency);
  return `${sign}${symbol}${formatted}`;
}

/** Format without a currency symbol, for table columns. */
export function formatNumber(cents: Cents): string {
  const dollars = centsToDollars(cents);
  const sign = dollars < 0 ? '-' : '';
  const abs = Math.abs(dollars);
  const formatted = abs.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `${sign}${formatted}`;
}

/** Format for display in parentheses (accounting convention for negatives). */
export function formatAccounting(cents: Cents, currency = 'USD'): string {
  if (cents < 0) {
    return `(${formatMoney(Math.abs(cents), currency)})`;
  }
  return formatMoney(cents, currency);
}

export function currencySymbol(currency: string): string {
  switch (currency.toUpperCase()) {
    case 'USD':
      return '$';
    case 'EUR':
      return '€';
    case 'GBP':
      return '£';
    case 'CAD':
      return 'C$';
    case 'AUD':
      return 'A$';
    default:
      return currency + ' ';
  }
}

export function sumCents(values: Cents[]): Cents {
  return values.reduce((acc, v) => acc + Math.round(v), 0);
}

export function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(1024));
  const value = bytes / Math.pow(1024, i);
  return `${value.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

export function formatPercent(ratio: number): string {
  if (!isFinite(ratio)) return '—';
  const pct = ratio * 100;
  const sign = pct < 0 ? '-' : '';
  return `${sign}${Math.abs(pct).toFixed(1)}%`;
}
