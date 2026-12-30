// Marks are stored as whole numbers (ms for time, cm for distance and height,
// tenths of m/s for wind) and only formatted for display.
import { ATHLETICS_DEFAULTS, type AthleticsTiming } from './types.js';

const STEP_MS: Record<AthleticsTiming, number> = { hand: 100, fully_automatic: 10 };

/**
 * "11.92", "1:52.3", "1:02:03.40" -> milliseconds. Null when it isn't a time.
 * Thousandths are kept (they break ties); anything finer is dropped.
 */
export function parseRaceTime(input: string): number | null {
  const s = input.trim();
  if (!/^\d+(:\d{1,2}){0,2}(\.\d+)?$/.test(s)) return null;
  const [whole, frac = ''] = s.split('.');
  const parts = whole.split(':').map(Number);
  if (parts.slice(1).some((n) => n >= 60)) return null;
  const secs = parts.reduce((acc, n) => acc * 60 + n, 0);
  const ms = Number((frac + '000').slice(0, 3));
  return secs * 1000 + ms;
}

/** The time as shown and ranked: rounded UP to the timing's precision (11.921 -> 11.93 FAT, 12.0 hand). */
export function roundRaceTime(ms: number, timing: AthleticsTiming): number {
  const step = STEP_MS[timing];
  return Math.ceil(ms / step) * step;
}

/** 11930 -> "11.93"; 112300 -> "1:52.30"; hand timing shows tenths. */
export function formatRaceTime(ms: number, timing: AthleticsTiming = ATHLETICS_DEFAULTS.timing): string {
  const r = roundRaceTime(ms, timing);
  const digits = timing === 'hand' ? 1 : 2;
  const totalSecs = Math.floor(r / 1000);
  const frac = String(r % 1000).padStart(3, '0').slice(0, digits);
  const h = Math.floor(totalSecs / 3600);
  const m = Math.floor((totalSecs % 3600) / 60);
  const sec = totalSecs % 60;
  if (h) return `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}.${frac}`;
  if (m) return `${m}:${String(sec).padStart(2, '0')}.${frac}`;
  return `${sec}.${frac}`;
}

/** "6.237" -> 623 cm. Distances and heights round DOWN to the whole centimetre. */
export function parseMetres(input: string): number | null {
  const s = input.trim();
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const [m, frac = ''] = s.split('.');
  return Number(m) * 100 + Number((frac + '00').slice(0, 2));
}

/** 623 -> "6.23". */
export function formatMetres(cm: number): string {
  return `${Math.floor(cm / 100)}.${String(cm % 100).padStart(2, '0')}`;
}

/** "+2.1", "-0.4", "1.5" -> tenths of m/s (21, -4, 15). Wind is read to one decimal. */
export function parseWind(input: string): number | null {
  const s = input.trim();
  if (!/^[+-]?\d+(\.\d)?$/.test(s)) return null;
  return Math.round(Number(s) * 10);
}

/** 21 -> "+2.1", -4 -> "-0.4", 0 -> "0.0". */
export function formatWind(tenths: number): string {
  const sign = tenths > 0 ? '+' : tenths < 0 ? '-' : '';
  const a = Math.abs(tenths);
  return `${sign}${Math.floor(a / 10)}.${a % 10}`;
}

/** Above +2.0 m/s: still placed, but flagged wind-assisted. */
export const isWindAssisted = (tenths: number | null | undefined, limit: number = ATHLETICS_DEFAULTS.windLimitTenths): boolean =>
  tenths != null && tenths > limit;
