import { test as setup } from "@playwright/test";

/** Fake OIDC session for the responsive audit. The API is mocked, so tokens are unsigned. */
const jwt = (claims: Record<string, unknown>) =>
  ["none", claims]
    .map((p, i) => (i === 0 ? "e30" : Buffer.from(JSON.stringify(p)).toString("base64url")))
    .join(".") + ".x";

setup("fake session", async ({ page }) => {
  const now = Math.floor(Date.now() / 1000);
  const claims = {
    sub: "auth0|audit",
    email: "audit@example.com",
    name: "Audit",
    iat: now,
    exp: now + 3600,
  };
  const user = {
    access_token: jwt({ ...claims, permissions: ["admin"] }),
    id_token: jwt(claims),
    token_type: "Bearer",
    scope: "openid profile email",
    expires_at: now + 3600,
    profile: { ...claims, iss: "https://responsive-audit.invalid/", aud: "responsive-audit" },
  };
  await page.goto("");
  await page.evaluate(
    (u) =>
      localStorage.setItem(
        "oidc.user:https://responsive-audit.invalid:responsive-audit",
        JSON.stringify(u)
      ),
    user
  );
  await page.context().storageState({ path: "e2e/.auth/responsive.json" });
});
