import { describe, expect, it } from 'vitest';
import { CanonicalJsonError, canonicalJson, sha256Hex } from '../src/receipt/canonical.js';

describe('canonicalJson', () => {
  it('sorts keys recursively and strips whitespace', () => {
    expect(canonicalJson({ b: 1, a: { z: 'x', y: [3, 2, 1] } })).toBe('{"a":{"y":[3,2,1],"z":"x"},"b":1}');
  });

  it('is insensitive to insertion order', () => {
    const a = canonicalJson({ z: 'last', a: 'first', m: { b: 2, a: 1 } });
    const b = canonicalJson({ m: { a: 1, b: 2 }, a: 'first', z: 'last' });
    expect(a).toBe(b);
  });

  it('rejects floats, -0, NaN and undefined', () => {
    expect(() => canonicalJson({ x: 1.5 })).toThrow(CanonicalJsonError);
    expect(() => canonicalJson({ x: -0 })).toThrow(CanonicalJsonError);
    expect(() => canonicalJson({ x: Number.NaN })).toThrow(CanonicalJsonError);
    expect(() => canonicalJson({ x: undefined })).toThrow(CanonicalJsonError);
    expect(() => canonicalJson({ x: 10n })).toThrow(CanonicalJsonError);
  });

  it('escapes strings like JSON.stringify', () => {
    expect(canonicalJson({ s: 'a"b\n\u00e9' })).toBe('{"s":"a\\"b\\n\u00e9"}');
  });

  it('hashes deterministically', () => {
    expect(sha256Hex(canonicalJson({ b: 2, a: 1 }))).toBe(sha256Hex('{"a":1,"b":2}'));
    expect(sha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  });
});
