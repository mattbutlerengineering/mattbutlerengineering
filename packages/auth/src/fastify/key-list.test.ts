import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import type { JWK } from "jose";
import { createJoseVerifier, VerifierUnavailableError } from "./plugin.js";

const AUTHORITY = "https://test.auth0.com";
const AUDIENCE = "https://api.example.com";

/** The real jose verifier, with only the provider's key list endpoint stubbed. */
describe("createJoseVerifier when the key list cannot be read", () => {
  let token: string;
  let otherKeyToken: string;
  let publicJwk: JWK;
  const fetchKeys = vi.fn<typeof fetch>();

  const sign = (key: CryptoKey, kid: string) =>
    new SignJWT({})
      .setProtectedHeader({ alg: "RS256", kid })
      .setSubject("auth0|me")
      .setIssuer(`${AUTHORITY}/`)
      .setAudience(AUDIENCE)
      .setIssuedAt()
      .setExpirationTime("1h")
      .sign(key);

  beforeAll(async () => {
    const pair = await generateKeyPair("RS256");
    publicJwk = { ...(await exportJWK(pair.publicKey)), kid: "k1", alg: "RS256", use: "sig" };
    token = await sign(pair.privateKey, "k1");
    otherKeyToken = await sign(pair.privateKey, "unknown");
  });

  beforeEach(() => {
    fetchKeys.mockReset();
    vi.stubGlobal("fetch", fetchKeys);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each([
    ["the provider is unreachable", () => Promise.reject(new TypeError("fetch failed"))],
    [
      "the provider times out",
      () => Promise.reject(new DOMException("The operation timed out", "TimeoutError")),
    ],
    [
      "the provider answers with an error",
      () => Promise.resolve(new Response("busy", { status: 503 })),
    ],
    [
      "the provider answers with a web page",
      () => Promise.resolve(new Response("<html></html>", { status: 200 })),
    ],
  ])("says the check was unavailable when %s", async (_name, answer) => {
    fetchKeys.mockImplementation(answer);

    const failure = createJoseVerifier(AUTHORITY, AUDIENCE)(token);

    await expect(failure).rejects.toBeInstanceOf(VerifierUnavailableError);
  });

  it("still accepts a good token and refuses one signed with an unknown key", async () => {
    fetchKeys.mockImplementation(() => Promise.resolve(Response.json({ keys: [publicJwk] })));
    const verify = createJoseVerifier(AUTHORITY, AUDIENCE);

    await expect(verify(token)).resolves.toMatchObject({ sub: "auth0|me" });
    await expect(verify(otherKeyToken)).rejects.toMatchObject({ code: "ERR_JWKS_NO_MATCHING_KEY" });
  });

  it("refuses a malformed token without reading the key list", async () => {
    const failure = createJoseVerifier(AUTHORITY, AUDIENCE)("not.a.token");

    await expect(failure).rejects.not.toBeInstanceOf(VerifierUnavailableError);
    expect(fetchKeys).not.toHaveBeenCalled();
  });
});
