import { createHmac } from "node:crypto";
import { getDemoSessionConfig } from "../config/demo-session.js";
import { secureCompareHex } from "../lib/secure-compare.js";

export const DEMO_TOKEN_PREFIX = "mbe_demo_";
export const DEMO_SUB_PREFIX = "demo:";
export const DEMO_SESSION_TTL_MS = 24 * 60 * 60 * 1000;

const TOKEN_SECRET = getDemoSessionConfig({
  nodeEnv: process.env.NODE_ENV,
  secret: process.env.DEMO_SESSION_SECRET,
}).secret;

export interface DemoSessionClaims {
  readonly sessionId: string;
  readonly venueId: string;
  readonly exp: number;
}

export function isDemoToken(token: string): boolean {
  return token.startsWith(DEMO_TOKEN_PREFIX);
}

export function demoUserSub(sessionId: string): string {
  return `${DEMO_SUB_PREFIX}${sessionId}`;
}

export function isDemoUserSub(sub: string | undefined): boolean {
  return typeof sub === "string" && sub.startsWith(DEMO_SUB_PREFIX);
}

function signPayload(payload: string): string {
  return createHmac("sha256", TOKEN_SECRET).update(payload).digest("hex");
}

export function mintDemoSessionToken(claims: DemoSessionClaims, now: number = Date.now()): string {
  if (claims.exp <= now) {
    throw new Error("Demo session token expiry must be in the future");
  }
  const payload = `${claims.sessionId}:${claims.venueId}:${claims.exp}`;
  const signature = signPayload(payload);
  return `${DEMO_TOKEN_PREFIX}${Buffer.from(`${payload}:${signature}`).toString("base64url")}`;
}

export function readDemoSessionToken(
  token: string,
  now: number = Date.now()
): DemoSessionClaims | null {
  if (!isDemoToken(token)) return null;
  let decoded: string;
  try {
    decoded = Buffer.from(token.slice(DEMO_TOKEN_PREFIX.length), "base64url").toString();
  } catch {
    return null;
  }
  const parts = decoded.split(":");
  if (parts.length !== 4) return null;
  const [sessionId, venueId, expRaw, signature] = parts;
  if (!sessionId || !venueId || !expRaw || !signature) return null;
  const exp = Number(expRaw);
  if (!Number.isFinite(exp) || exp <= now) return null;
  const expected = signPayload(`${sessionId}:${venueId}:${expRaw}`);
  if (!secureCompareHex(signature, expected)) return null;
  return { sessionId, venueId, exp };
}
