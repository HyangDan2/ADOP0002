/**
 * Number and money formatting shared by every screen and export.
 *
 * All amounts are stored as plain numbers in the model currency. JPY never shows
 * decimals, USD/EUR show two. Rates (unit prices) keep up to two decimals because
 * figures like `4.2 円/vCPU時` or `0.42 円/1kトークン` are meaningful.
 */

import type { Currency } from '../engine/cost/types';

export const CURRENCY_SYMBOL: Record<Currency, string> = { JPY: '¥', USD: '$', EUR: '€' };
export const CURRENCY_DECIMALS: Record<Currency, number> = { JPY: 0, USD: 2, EUR: 2 };

const groupFormatter = (digits: number) =>
  new Intl.NumberFormat('ja-JP', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });

export function formatMoney(value: number, currency: Currency = 'JPY', digits?: number): string {
  if (!Number.isFinite(value)) return '—';
  const decimals = digits ?? CURRENCY_DECIMALS[currency];
  const rounded = Math.abs(value) < 10 ** -decimals / 2 ? 0 : value;
  const body = groupFormatter(decimals).format(Math.abs(rounded));
  return `${rounded < 0 ? '-' : ''}${CURRENCY_SYMBOL[currency]}${body}`;
}

export function formatNumber(value: number, digits = 0): string {
  if (!Number.isFinite(value)) return '—';
  return groupFormatter(digits).format(value);
}

export function formatRate(value: number): string {
  if (!Number.isFinite(value)) return '—';
  const formatter = new Intl.NumberFormat('ja-JP', {
    minimumFractionDigits: 0,
    maximumFractionDigits: Math.abs(value) < 1 ? 4 : 2,
  });
  return formatter.format(value);
}

export function formatPercent(value: number, digits = 1): string {
  if (!Number.isFinite(value)) return '—';
  return `${(value * 100).toFixed(digits)}%`;
}

export function formatDeltaMoney(value: number, currency: Currency = 'JPY'): string {
  if (!Number.isFinite(value) || value === 0) return formatMoney(0, currency);
  return `${value > 0 ? '+' : '-'}${formatMoney(Math.abs(value), currency)}`;
}

/** AX / node labels: 1.2億, 6,640万, $1.2M. */
export function formatCompactMoney(value: number, currency: Currency = 'JPY'): string {
  if (!Number.isFinite(value)) return '—';
  const sign = value < 0 ? '-' : '';
  const abs = Math.abs(value);

  if (currency === 'JPY') {
    if (abs >= 1e8) return `${sign}${CURRENCY_SYMBOL.JPY}${(abs / 1e8).toFixed(abs >= 1e9 ? 0 : 2)}億`;
    if (abs >= 1e4) {
      const man = abs / 1e4;
      return `${sign}${CURRENCY_SYMBOL.JPY}${man >= 100 ? man.toFixed(0) : man.toFixed(1)}万`;
    }
    return `${sign}${CURRENCY_SYMBOL.JPY}${groupFormatter(0).format(abs)}`;
  }

  if (abs >= 1e9) return `${sign}${CURRENCY_SYMBOL[currency]}${(abs / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${sign}${CURRENCY_SYMBOL[currency]}${(abs / 1e6).toFixed(2)}M`;
  if (abs >= 1e3) return `${sign}${CURRENCY_SYMBOL[currency]}${(abs / 1e3).toFixed(1)}K`;
  return `${sign}${CURRENCY_SYMBOL[currency]}${abs.toFixed(0)}`;
}

export function formatQuantity(value: number): string {
  if (!Number.isFinite(value)) return '—';
  return new Intl.NumberFormat('ja-JP', { maximumFractionDigits: 3 }).format(value);
}

export function formatTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat('ja-JP', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

/**
 * Local wall-clock time (HH:mm:ss) for a stored ISO timestamp.
 *
 * Every ML timestamp is stored as an ISO string in UTC; slicing that string
 * (`.slice(11, 19)`) would print UTC and make a prediction made a minute ago
 * look nine hours old in KST. Screen output always goes through here.
 */
export function formatClockTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat('ja-JP', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(date);
}

export function timeAgo(iso: string, reference = Date.now()): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const seconds = Math.max(0, Math.round((reference - date.getTime()) / 1000));
  if (seconds < 45) return 'たった今';
  if (seconds < 3600) return `${Math.round(seconds / 60)} 分前`;
  if (seconds < 86400) return `${Math.round(seconds / 3600)} 時間前`;
  if (seconds < 86400 * 30) return `${Math.round(seconds / 86400)} 日前`;
  return formatTimestamp(iso);
}

const FULL_WIDTH_DIGITS = /[０-９]/g;

/** Parse a user-typed number: full-width digits, thousands separators, ¥/円. */
export function parseNumericInput(input: string): number | null {
  const normalized = input
    .replace(FULL_WIDTH_DIGITS, (char) => String.fromCharCode(char.charCodeAt(0) - 0xfee0))
    .replace(/[,\s¥$€円]/g, '');
  if (!normalized || normalized === '-' || normalized === '.' || normalized === '-.') return null;
  const value = Number(normalized);
  return Number.isFinite(value) ? value : null;
}
