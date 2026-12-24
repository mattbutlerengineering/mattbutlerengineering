import { timingSafeEqual } from "crypto";

const HEX_RE = /^[0-9a-fA-F]*$/;

// HMAC signatures are hex-encoded digests. Comparing them with `!==` is
// timing-sensitive — it short-circuits on the first differing byte, which
// leaks timing information an attacker could use to forge a valid
// signature. Validate string length and hex alphabet before `Buffer.from(..., "hex")`
// because Node silently stops decoding at the first non-hex character and drops
// trailing odd nibbles.
export function secureCompareHex(actual: string, expected: string): boolean {
  if (
    actual.length !== expected.length ||
    actual.length % 2 !== 0 ||
    !HEX_RE.test(actual) ||
    !HEX_RE.test(expected)
  ) {
    return false;
  }
  const actualBuf = Buffer.from(actual, "hex");
  const expectedBuf = Buffer.from(expected, "hex");
  return actualBuf.length === expectedBuf.length && timingSafeEqual(actualBuf, expectedBuf);
}
