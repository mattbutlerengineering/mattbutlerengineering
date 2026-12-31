/**
 * What the booking surge test's seed script and k6 scenario share (#15067). Plain data and a plain
 * pattern, because k6 has no `URL` and no Node modules.
 */

export const SURGE_VENUE = {
  id: "load-surge",
  slug: "load-surge",
  name: "Load Test Surge",
  tables: 5,
};
export const CONTROL_VENUE = {
  id: "load-control",
  slug: "load-control",
  name: "Load Test Control",
  tables: 20,
};

/**
 * The test only ever runs against this machine. Fails closed: userinfo may not hold `/ ? # \`,
 * any of which would end the real host early.
 */
const LOCAL_URL =
  /^(?:https?|postgres(?:ql)?):\/\/(?:[^@/?#\\]*@)?(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:[/?#]|$)/;

/** A Postgres URL can override its host in the query string. */
const HOST_OVERRIDE = /[?&]host(?:addr)?=/i;

export function isLocalUrl(value) {
  return typeof value === "string" && LOCAL_URL.test(value) && !HOST_OVERRIDE.test(value);
}
