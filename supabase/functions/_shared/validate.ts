import { HttpError } from "./http.ts";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// deno-lint-ignore no-control-regex
const CTRL_RE = /[\u0000-\u001f\u007f]/g;

export const bad = (field: string) => new HttpError(400, `invalid_${field}`);

export function uuid(v: unknown, field: string): string {
  if (typeof v !== "string" || !UUID_RE.test(v)) throw bad(field);
  return v.toLowerCase();
}

export function text(
  v: unknown,
  field: string,
  opts: { min?: number; max: number; optional?: boolean },
): string | undefined {
  if (v === undefined || v === null || v === "") {
    if (opts.optional) return undefined;
    throw bad(field);
  }
  if (typeof v !== "string") throw bad(field);
  const s = v.replace(CTRL_RE, " ").trim();
  if (s.length < (opts.min ?? 1) || s.length > opts.max) throw bad(field);
  return s;
}

export function int(
  v: unknown,
  field: string,
  opts: { min: number; max: number; optional?: boolean; fallback?: number },
): number | undefined {
  if (v === undefined || v === null) {
    if (opts.fallback !== undefined) return opts.fallback;
    if (opts.optional) return undefined;
    throw bad(field);
  }
  if (typeof v !== "number" || !Number.isInteger(v) || v < opts.min || v > opts.max) throw bad(field);
  return v;
}

export function num(
  v: unknown,
  field: string,
  opts: { min: number; max: number; optional?: boolean },
): number | undefined {
  if (v === undefined || v === null) {
    if (opts.optional) return undefined;
    throw bad(field);
  }
  if (typeof v !== "number" || !Number.isFinite(v) || v < opts.min || v > opts.max) throw bad(field);
  return v;
}

export function bool(v: unknown, field: string, opts: { optional?: boolean; fallback?: boolean } = {}): boolean | undefined {
  if (v === undefined || v === null) {
    if (opts.fallback !== undefined) return opts.fallback;
    if (opts.optional) return undefined;
    throw bad(field);
  }
  if (typeof v !== "boolean") throw bad(field);
  return v;
}

export function oneOf<T extends string>(
  v: unknown,
  field: string,
  allowed: readonly T[],
  opts: { optional?: boolean; fallback?: T } = {},
): T | undefined {
  if (v === undefined || v === null) {
    if (opts.fallback !== undefined) return opts.fallback;
    if (opts.optional) return undefined;
    throw bad(field);
  }
  if (typeof v !== "string" || !(allowed as readonly string[]).includes(v)) throw bad(field);
  return v as T;
}

export const isLat = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && Math.abs(n) <= 90;
export const isLng = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && Math.abs(n) <= 180;
export const round6 = (n: number) => Math.round(n * 1e6) / 1e6;
