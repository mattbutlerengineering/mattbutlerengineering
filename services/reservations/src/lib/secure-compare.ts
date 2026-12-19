import { timingSafeEqual } from "crypto";

// HMAC signatures are hex-encoded digests. Comparing them with `!==` is
// timing-sensitive — it short-circuits on the first differing byte, which
// leaks timing information an attacker could use to forge a valid
// signature. `timingSafeEqual` throws on length mismatch, so the length
// check must happen first.
export function secureCompareHex(actual: string, expected: string): boolean {
  const actualBuf = Buffer.from(actual, "hex");
  const expectedBuf = Buffer.from(expected, "hex");
  return actualBuf.length === expectedBuf.length && timingSafeEqual(actualBuf, expectedBuf);
}
