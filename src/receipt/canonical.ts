import { createHash } from 'node:crypto';

export class CanonicalJsonError extends Error {}

/**
 * Deterministic JSON for hashing and signing:
 *   - object keys sorted (UTF-16 code unit order, i.e. Array.prototype.sort)
 *   - no whitespace
 *   - integers only (no floats, no -0, no NaN/Infinity)
 *   - arrays keep their order
 *   - undefined, bigint, functions and symbols are rejected (amounts are strings)
 */
export function canonicalJson(value: unknown): string {
  if (value === null) return 'null';
  switch (typeof value) {
    case 'boolean':
      return value ? 'true' : 'false';
    case 'string':
      return JSON.stringify(value);
    case 'number': {
      if (!Number.isFinite(value)) throw new CanonicalJsonError('canonical JSON forbids non-finite numbers');
      if (!Number.isInteger(value)) throw new CanonicalJsonError(`canonical JSON forbids floats (got ${value})`);
      if (Object.is(value, -0)) throw new CanonicalJsonError('canonical JSON forbids -0');
      return String(value);
    }
    case 'object': {
      if (Array.isArray(value)) return `[${value.map((v) => canonicalJson(v)).join(',')}]`;
      if (value instanceof Date) throw new CanonicalJsonError('canonical JSON does not accept Date objects; use ISO strings');
      const obj = value as Record<string, unknown>;
      const keys = Object.keys(obj).sort();
      const parts: string[] = [];
      for (const key of keys) {
        const v = obj[key];
        if (v === undefined) throw new CanonicalJsonError(`canonical JSON forbids undefined (key "${key}")`);
        parts.push(`${JSON.stringify(key)}:${canonicalJson(v)}`);
      }
      return `{${parts.join(',')}}`;
    }
    default:
      throw new CanonicalJsonError(`canonical JSON forbids ${typeof value}`);
  }
}

export function sha256Hex(data: string | Uint8Array): string {
  return createHash('sha256').update(data).digest('hex');
}
