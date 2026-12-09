import type { FastifyInstance, FastifyPluginAsync } from "fastify";
import { z } from "zod";
import { type ProblemDetails, createProblemDetails } from "@mbe/types";
import { extractIssueIntent, intentToRoutingContext, routeModelWithReason } from "@mbe/agent-core";
import type { IssueInput } from "@mbe/agent-core";
import { sessionService } from "../services/session.js";
import { triggerSession } from "../services/session-trigger.js";
import { createRawBodyCaptureHook, createVerifiedBodyPreHandler } from "../lib/verified-webhook.js";
import { defaultDeliveryDedupStore } from "../services/webhook-delivery-dedup.js";

const GITHUB_API_BASE = "https://api.github.com";
const REQUIRED_PERMISSION = "write";

interface CollaboratorPermission {
  permission: string;
  role_name: string;
}

// ── Types for GitHub webhook payloads ────────────────────────────────
//
// Parsed with zod before use (see dispatchGitHubEvent) rather than cast with
// `as`, so a GitHub payload shape we don't model is logged and skipped
// instead of throwing inside the fire-and-forget dispatch.

const GitHubIssueEventSchema = z.object({
  action: z.string(),
  label: z.object({ name: z.string() }).optional(),
  issue: z.object({
    number: z.number(),
    title: z.string(),
    body: z.string().nullable(),
    html_url: z.string(),
    labels: z.array(z.object({ name: z.string() })),
  }),
  repository: z.object({
    full_name: z.string(),
    default_branch: z.string(),
  }),
  sender: z.object({ login: z.string(), type: z.string() }),
});
type GitHubIssueEvent = z.infer<typeof GitHubIssueEventSchema>;

const GitHubIssueCommentEventSchema = z.object({
  action: z.string(),
  comment: z.object({
    body: z.string(),
    html_url: z.string(),
    user: z.object({ login: z.string() }),
  }),
  issue: z.object({
    number: z.number(),
    title: z.string(),
    html_url: z.string(),
    pull_request: z.object({ url: z.string() }).optional(),
  }),
  repository: z.object({
    full_name: z.string(),
    default_branch: z.string(),
  }),
  sender: z.object({ login: z.string(), type: z.string() }),
});
type GitHubIssueCommentEvent = z.infer<typeof GitHubIssueCommentEventSchema>;

const GitHubCheckRunEventSchema = z.object({
  action: z.string(),
  check_run: z.object({
    conclusion: z.string().nullable(),
    name: z.string(),
    head_sha: z.string(),
    check_suite: z.object({
      head_branch: z.string().nullable(),
    }),
  }),
  repository: z.object({
    full_name: z.string(),
    default_branch: z.string(),
  }),
});
type GitHubCheckRunEvent = z.infer<typeof GitHubCheckRunEventSchema>;

// ── Constants ────────────────────────────────────────────────────────

const GITHUB_REPO_RE = /^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/;
const GITHUB_USERNAME_RE = /^[a-zA-Z0-9_.-]+$/;

const AGENT_LABEL = "agent";
const AGENT_COMMAND_PATTERN = /^\/agent\s+(.+)/i;
const MAX_CI_RETRIES = 3;
const AGENT_BRANCH_PREFIX = "agent/";

async function checkCollaboratorPermission(
  username: string,
  repository: string,
  githubToken: string
): Promise<boolean> {
  if (!GITHUB_REPO_RE.test(repository) || !GITHUB_USERNAME_RE.test(username)) {
    return false;
  }

  try {
    const response = await fetch(
      `${GITHUB_API_BASE}/repos/${repository}/collaborators/${username}/permission`,
      {
        headers: {
          Authorization: `Bearer ${githubToken}`,
          Accept: "application/vnd.github.v3+json",
          "User-Agent": "mattbutlerengineering-agent-service",
        },
      }
    );

    if (!response.ok) {
      return false;
    }

    const data = (await response.json()) as CollaboratorPermission;
    const permissionLevel = data.permission || data.role_name;

    const permissionHierarchy: Record<string, number> = {
      admin: 4,
      maintain: 3,
      write: 2,
      read: 1,
      none: 0,
    };

    const userLevel = permissionHierarchy[permissionLevel] ?? 0;
    const requiredLevel = permissionHierarchy[REQUIRED_PERMISSION] ?? 2;

    return userLevel >= requiredLevel;
  } catch {
    return false;
  }
}

// ── Routes ───────────────────────────────────────────────────────────

export const webhookRoutes: FastifyPluginAsync = async (fastify) => {
  fastify.addHook("preParsing", createRawBodyCaptureHook());
  fastify.addHook(
    "preHandler",
    createVerifiedBodyPreHandler({
      header: "x-hub-signature-256",
      secretEnv: "GITHUB_WEBHOOK_SECRET",
      format: "sha256=",
    })
  );

  // POST /v1/webhooks/github — Handle GitHub webhook events
  // github[js/missing-rate-limiting] — restrictive limit for high-impact webhook
  fastify.post<{
    Body: unknown;
    Reply: { received: true } | ProblemDetails;
  }>(
    "/github",
    {
      schema: {
        summary: "GitHub webhook receiver",
        operationId: "handleGitHubWebhook",
        description:
          "Handles GitHub webhook events to automatically trigger agent sessions. " +
          "Supports: issue labeled 'agent', PR comments with '/agent', and CI failure retries.",
        tags: ["Webhooks"],
        response: {
          200: {
            type: "object",
            properties: { received: { type: "boolean" } },
          },
          401: { $ref: "AgentProblemDetails#" },
        },
      },
      config: { rateLimit: { max: 20, timeWindow: "1 minute" } },
    },
    async (request, reply) => {
      const githubToken = process.env.GITHUB_TOKEN;
      if (!githubToken) {
        fastify.log.warn("GITHUB_TOKEN not configured — cannot verify collaborator permissions");
        return reply
          .code(401)
          .send(createProblemDetails(401, "Unauthorized", "GitHub token not configured"));
      }

      const eventType = request.headers["x-github-event"] as string | undefined;
      const deliveryId = request.headers["x-github-delivery"] as string | undefined;

      // Redeliveries carry the same x-github-delivery id as the original
      // attempt. Claim it before doing any work so a replay is a synchronous
      // no-op — it never reaches dispatchGitHubEvent, let alone triggerSession.
      if (deliveryId && !defaultDeliveryDedupStore.claim(deliveryId)) {
        fastify.log.info({ deliveryId, eventType }, "Duplicate GitHub webhook delivery — skipping");
        return { received: true };
      }

      // Acknowledge inside GitHub's 10s delivery window. The work below
      // (extractIssueIntent's Haiku call, checkCollaboratorPermission's REST
      // round trip, triggerSession) can exceed that window on its own, which
      // is what causes GitHub to mark the delivery failed and redeliver it.
      // Dispatch fire-and-forget — the same shape triggerSession itself uses
      // for executeSession() in services/session-trigger.ts — and log any
      // failure via the structured (pino) fastify.log instead of losing it.
      dispatchGitHubEvent(fastify, eventType, request.body, githubToken).catch((err) => {
        fastify.log.error({ err, eventType, deliveryId }, "GitHub webhook event handling failed");
      });

      return { received: true };
    }
  );
};

// ── Event dispatch ───────────────────────────────────────────────────

async function dispatchGitHubEvent(
  fastify: FastifyInstance,
  eventType: string | undefined,
  body: unknown,
  githubToken: string
): Promise<void> {
  switch (eventType) {
    case "issues": {
      const parsed = GitHubIssueEventSchema.safeParse(body);
      if (!parsed.success) {
        fastify.log.warn(
          { eventType, issues: parsed.error.issues },
          "Malformed GitHub webhook payload"
        );
        return;
      }
      await handleIssueEvent(fastify, parsed.data, githubToken);
      return;
    }

    case "issue_comment": {
      const parsed = GitHubIssueCommentEventSchema.safeParse(body);
      if (!parsed.success) {
        fastify.log.warn(
          { eventType, issues: parsed.error.issues },
          "Malformed GitHub webhook payload"
        );
        return;
      }
      await handleIssueCommentEvent(fastify, parsed.data, githubToken);
      return;
    }

    case "check_run": {
      const parsed = GitHubCheckRunEventSchema.safeParse(body);
      if (!parsed.success) {
        fastify.log.warn(
          { eventType, issues: parsed.error.issues },
          "Malformed GitHub webhook payload"
        );
        return;
      }
      await handleCheckRunEvent(fastify, parsed.data);
      return;
    }

    default:
      fastify.log.debug({ eventType }, "Ignoring unhandled GitHub event");
  }
}

// ── Event handlers ───────────────────────────────────────────────────

async function handleIssueEvent(
  fastify: {
    log: {
      info: (...args: unknown[]) => void;
      warn: (...args: unknown[]) => void;
      error: (...args: unknown[]) => void;
    };
  },
  event: GitHubIssueEvent,
  githubToken: string
): Promise<void> {
  // Only handle "labeled" action with the agent label
  if (event.action !== "labeled") return;
  if (event.label?.name !== AGENT_LABEL) return;

  const hasPermission = await checkCollaboratorPermission(
    event.sender.login,
    event.repository.full_name,
    githubToken
  );

  if (!hasPermission) {
    fastify.log.warn(
      { user: event.sender.login, issue: event.issue.number },
      "Unauthorized user attempted to trigger agent session"
    );
    return;
  }

  // Attempt structured intent extraction via Haiku
  const intent = await extractIssueIntent(
    event.issue.title,
    event.issue.body ?? "",
    event.issue.number
  );

  let taskDescription: string;
  if (intent) {
    taskDescription = intent.taskDescription;
    fastify.log.info(
      { issueNumber: event.issue.number, scope: intent.estimatedScope },
      "Issue intent extracted"
    );
  } else {
    // Fall back to raw concatenation if extraction fails
    taskDescription =
      `Issue #${event.issue.number}: ${event.issue.title}\n\n` +
      `${event.issue.body ?? "No description provided."}\n\n` +
      `Source: ${event.issue.html_url}`;
    fastify.log.warn(
      { issueNumber: event.issue.number },
      "Intent extraction failed — using raw issue text"
    );
  }

  // Route the model: use intent-derived context when available, regex-only otherwise.
  const issueInput: IssueInput = {
    title: event.issue.title,
    labels: event.issue.labels.map((l) => l.name),
    body: event.issue.body ?? "",
  };
  const routingCtx = intent ? intentToRoutingContext(intent) : undefined;
  const { modelId } = routeModelWithReason(issueInput, routingCtx);

  const result = await triggerSession({
    taskDescription,
    baseBranch: event.repository.default_branch,
    model: modelId,
  });

  if (!result.accepted) {
    fastify.log.warn(
      { issueNumber: event.issue.number },
      "Concurrency cap reached — session not created"
    );
  }
}

async function handleIssueCommentEvent(
  fastify: {
    log: {
      info: (...args: unknown[]) => void;
      warn: (...args: unknown[]) => void;
      error: (...args: unknown[]) => void;
    };
  },
  event: GitHubIssueCommentEvent,
  githubToken: string
): Promise<void> {
  if (event.action !== "created") return;

  // Only handle PR comments (issues with a pull_request field)
  if (!event.issue.pull_request) return;

  const match = event.comment.body.match(AGENT_COMMAND_PATTERN);
  if (!match) return;

  const hasPermission = await checkCollaboratorPermission(
    event.comment.user.login,
    event.repository.full_name,
    githubToken
  );

  if (!hasPermission) {
    fastify.log.warn(
      { user: event.comment.user.login, pr: event.issue.number },
      "Unauthorized user attempted to trigger agent session via comment"
    );
    return;
  }

  const instructionMatch = match[1];
  if (!instructionMatch) return;
  const taskInstruction = instructionMatch.trim();

  const taskDescription =
    `PR #${event.issue.number}: ${event.issue.title}\n\n` +
    `Instruction from @${event.comment.user.login}: ${taskInstruction}\n\n` +
    `Source: ${event.comment.html_url}`;

  fastify.log.info(
    { prNumber: event.issue.number, user: event.comment.user.login },
    "Creating session from PR comment"
  );

  const result = await triggerSession({
    taskDescription,
    baseBranch: event.repository.default_branch,
  });

  if (!result.accepted) {
    fastify.log.warn(
      { prNumber: event.issue.number },
      "Concurrency cap reached — session not created"
    );
  }
}

async function handleCheckRunEvent(
  fastify: {
    log: {
      info: (...args: unknown[]) => void;
      warn: (...args: unknown[]) => void;
      error: (...args: unknown[]) => void;
    };
  },
  event: GitHubCheckRunEvent
): Promise<void> {
  if (event.action !== "completed") return;
  if (event.check_run.conclusion !== "failure") return;

  // Only retry on agent-created branches
  const branch = event.check_run.check_suite.head_branch;
  if (!branch || !branch.startsWith(AGENT_BRANCH_PREFIX)) return;

  const retryCount = await sessionService.countCiRetries(branch);

  if (retryCount >= MAX_CI_RETRIES) {
    fastify.log.info({ branch, retries: retryCount }, "Max CI retries reached — skipping");
    return;
  }

  const taskDescription =
    `[CI Retry ${retryCount + 1}/${MAX_CI_RETRIES}] ` +
    `Fix CI failure on branch ${branch}.\n\n` +
    `Check run "${event.check_run.name}" failed at commit ${event.check_run.head_sha}.\n` +
    `Review the CI output and fix the failing tests or build errors.`;

  fastify.log.info({ branch, attempt: retryCount + 1 }, "Creating CI retry session");

  const result = await triggerSession({
    taskDescription,
    baseBranch: event.repository.default_branch,
  });

  if (!result.accepted) {
    fastify.log.warn({ branch }, "Concurrency cap reached — CI retry session not created");
  }
}
