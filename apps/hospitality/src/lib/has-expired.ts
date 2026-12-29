/** True once the instant has passed: a connection with this expiry no longer works (#14660). */
export function hasExpired(expiresAt: string): boolean {
  return Date.parse(expiresAt) <= Date.now();
}
