/**
 * Keeps bot reviews out of the review-burden numbers (#14085): a scanner's
 * comment is not a review stage.
 *
 * `gh pr list --json reviews` reports a bot with a bare login and no user type
 * (`github-advanced-security`), so the type is read from
 * `GET /repos/{o}/{r}/pulls/{n}/reviews`, once per distinct reviewer.
 */

import { execFileSync } from "node:child_process";

const BOT_SUFFIX = "[bot]";
const LOOKUP_TIMEOUT_MS = 30 * 1000;

/** True when the author object itself says it is a bot. */
export function isBotAuthor(author) {
  return author?.type === "Bot" || author?.is_bot === true || !!author?.login?.endsWith(BOT_SUFFIX);
}

function listReviewsViaGh(number) {
  const raw = execFileSync(
    "gh",
    ["api", `repos/{owner}/{repo}/pulls/${number}/reviews?per_page=100`],
    { encoding: "utf8", timeout: LOOKUP_TIMEOUT_MS }
  );
  return JSON.parse(raw);
}

/** Throws rather than guess: an unclassified reviewer must not count as a person. */
function isBotReviewer({ author, number }, listReviews) {
  if (isBotAuthor(author)) return true;
  if (author.type) return false;

  const users = listReviews(number).map((review) => review.user);
  const user =
    users.find((u) => u?.login === author.login) ??
    users.find((u) => u?.login === `${author.login}${BOT_SUFFIX}`);
  if (!user?.type) {
    throw new Error(`Cannot tell whether reviewer ${author.login} on PR #${number} is a bot`);
  }
  return user.type === "Bot";
}

/**
 * @param {Array<{ number: number, reviews?: Array<{ author?: { login?: string } }> }>} prs
 * @param {(number: number) => Array<{ user?: { login: string, type?: string } }>} [listReviews]
 * @returns new PR objects without the bot reviews
 */
export function excludeBotReviews(prs, listReviews = listReviewsViaGh) {
  const firstSeen = new Map();
  for (const pr of prs) {
    for (const { author } of pr.reviews ?? []) {
      if (author?.login && !firstSeen.has(author.login)) {
        firstSeen.set(author.login, { author, number: pr.number });
      }
    }
  }
  const bots = new Set(
    [...firstSeen].filter(([, seen]) => isBotReviewer(seen, listReviews)).map(([login]) => login)
  );
  return prs.map((pr) => ({
    ...pr,
    reviews: (pr.reviews ?? []).filter((review) => !bots.has(review.author?.login)),
  }));
}
