#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const reviewRoles = ["hospitality-regression-review", "hospitality-test-coverage-review"];

function requireReviewHead(pr, sha) {
  if (!Number.isSafeInteger(pr) || pr < 1 || !/^[a-f0-9]{40}$/.test(sha)) {
    throw new Error("A PR number and full head SHA are required");
  }
}

export function planReview({ pr, sha, files }) {
  requireReviewHead(pr, sha);
  if (!files.some((file) => file.startsWith("apps/hospitality/"))) return [];
  return reviewRoles.map((role) => ({
    role,
    pr,
    sha,
    prompt: readFileSync(new URL(`../.github/prompts/${role}.md`, import.meta.url), "utf8").trim(),
  }));
}

export function finishReview({ pr, sha, reviews }) {
  requireReviewHead(pr, sha);
  if (reviews.length !== reviewRoles.length) return null;
  const ordered = reviewRoles.map((role) =>
    reviews.find(
      (review) =>
        review.role === role &&
        review.sha === sha &&
        typeof review.findings === "string" &&
        review.findings.trim()
    )
  );
  if (ordered.some((review) => !review)) return null;
  return {
    evidence: `acmm-multi-agent-v1: #${pr} ${sha} ${reviewRoles.join(" ")}`,
    reviews: ordered,
  };
}

const [operation] = process.argv.slice(2);
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (operation !== "plan" && operation !== "finish")
    throw new Error("Usage: orchestrate.mjs plan|finish");
  const input = JSON.parse(readFileSync(0, "utf8"));
  const result = operation === "plan" ? planReview(input) : finishReview(input);
  process.stdout.write(`${JSON.stringify(result)}\n`);
  if (result === null) process.exitCode = 1;
}
