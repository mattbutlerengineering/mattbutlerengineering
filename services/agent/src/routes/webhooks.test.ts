import { createHmac } from "node:crypto";
import {
  describe,
  it,
  expect,
  vi,
  onTestFinished,
  beforeAll,
  afterAll,
  beforeEach,
  afterEach,
} from "vitest";
import type { FastifyInstance, InjectOptions } from "fastify";

// Mock @mbe/agent-core — keep routeModelWithReason / intentToRoutingContext mockable
// so we can verify the routing wiring without exercising the real SDK import.
vi.mock("@mbe/agent-core", () => ({
  extractIssueIntent: vi.fn().mockResolvedValue(null),
  routeModelWithReason: vi.fn().mockReturnValue({
    tier: "sonnet",
    modelId: "claude-sonnet-4-6",
    reason: "Default mock routing",
  }),
  intentToRoutingContext: vi.fn().mockReturnValue({
    sourceFilePaths: [],
    taskSignals: { tier: "standard", domains: [], contextBundles: [] },
  }),
}));

// Mock all service dependencies
vi.mock("../services/session.js", async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>;
  return {
    ...actual,
    sessionService: {
      list: vi.fn(),
      getById: vi.fn(),
      create: vi.fn(),
      countCiRetries: vi.fn(),
      updateStatus: vi.fn(),
      delete: vi.fn(),
      addEvent: vi.fn(),
      listEvents: vi.fn(),
    },
  };
});

vi.mock("../services/session-trigger.js", () => ({
  triggerSession: vi.fn(),
}));

vi.mock("../services/session-executor.js", () => ({
  executeSession: vi.fn().mockResolvedValue(undefined),
  cancelSession: vi.fn(),
  getActiveSessionCount: vi.fn().mockReturnValue(0),
}));

vi.mock("../services/database.js", async () => {
  const { createMockDatabaseService } = await import("@mbe/database/testing");
  return createMockDatabaseService();
});

vi.stubGlobal("fetch", vi.fn());

const mockFetch = vi.mocked(fetch);

import { sessionService } from "../services/session.js";
import { triggerSession } from "../services/session-trigger.js";
import { buildApp } from "../app.js";
import { extractIssueIntent, routeModelWithReason, intentToRoutingContext } from "@mbe/agent-core";

const WEBHOOK_SECRET = "test-webhook-secret";

const mockSession = {
  id: "session-from-webhook",
  status: "pending" as const,
  taskDescription: "Test task",
  userId: null,
  branchName: null,
  baseBranch: "main",
  model: "claude-sonnet-4-6",
  maxTurns: 50,
  maxBudgetUsd: 1.0,
  prUrl: null,
  prNumber: null,
  resultText: null,
  costUsd: null,
  inputTokens: null,
  outputTokens: null,
  numTurns: null,
  durationMs: null,
  parentId: null,
  errors: [],
  startedAt: null,
  completedAt: null,
  createdAt: "2026-02-27T00:00:00.000Z",
  updatedAt: "2026-02-27T00:00:00.000Z",
};

function signPayload(payload: string, secret: string): string {
  return `sha256=${createHmac("sha256", secret).update(payload).digest("hex")}`;
}

describe("Webhook Routes", () => {
  let app: FastifyInstance;
  const originalEnv = { ...process.env };

  // One app per file. @fastify/rate-limit keeps its counter on the app instance,
  // so every request gets its own client IP unless a test pins one (#10806).
  let ipCounter = 0;
  const inject = (opts: InjectOptions) =>
    app.inject({
      remoteAddress: `10.0.${Math.floor(++ipCounter / 250)}.${ipCounter % 250}`,
      ...opts,
    });

  beforeAll(async () => {
    app = await buildApp({ logger: false });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    process.env.GITHUB_WEBHOOK_SECRET = WEBHOOK_SECRET;
    process.env.GITHUB_TOKEN = "test-github-token";
    vi.mocked(triggerSession).mockResolvedValue({
      session: mockSession,
      accepted: true,
    });
  });

  afterEach(async () => {
    process.env = originalEnv;
    vi.clearAllMocks();
  });

  describe("POST /v1/webhooks/github", () => {
    it("returns 401 when signature is missing", async () => {
      const response = await inject({
        method: "POST",
        url: "/v1/webhooks/github",
        payload: { action: "labeled" },
        headers: {
          "x-github-event": "issues",
        },
      });

      expect(response.statusCode).toBe(401);
    });

    it("returns 401 when signature is invalid", async () => {
      const response = await inject({
        method: "POST",
        url: "/v1/webhooks/github",
        payload: { action: "labeled" },
        headers: {
          "x-github-event": "issues",
          "x-hub-signature-256": "sha256=invalid",
        },
      });

      expect(response.statusCode).toBe(401);
    });

    it("returns 401 when secret is not configured", async () => {
      delete process.env.GITHUB_WEBHOOK_SECRET;

      const response = await inject({
        method: "POST",
        url: "/v1/webhooks/github",
        payload: { action: "labeled" },
        headers: {
          "x-github-event": "issues",
        },
      });

      expect(response.statusCode).toBe(401);
    });

    describe("issue labeled event", () => {
      const issuePayload = {
        action: "labeled",
        label: { name: "agent" },
        issue: {
          number: 42,
          title: "Fix the login bug",
          body: "The login page throws a 500 error",
          html_url: "https://github.com/org/repo/issues/42",
          labels: [{ name: "agent" }, { name: "bug" }],
        },
        repository: {
          full_name: "org/repo",
          default_branch: "main",
        },
        sender: { login: "collaborator", type: "User" },
      };

      it("creates a session when issue is labeled 'agent'", async () => {
        mockFetch.mockResolvedValueOnce({
          ok: true,
          json: async () => ({ permission: "write" }),
        } as Response);

        const payloadStr = JSON.stringify(issuePayload);
        const signature = signPayload(payloadStr, WEBHOOK_SECRET);

        const response = await inject({
          method: "POST",
          url: "/v1/webhooks/github",
          payload: issuePayload,
          headers: {
            "x-github-event": "issues",
            "x-hub-signature-256": signature,
          },
        });

        expect(response.statusCode).toBe(200);
        expect(JSON.parse(response.body)).toEqual({ received: true });

        expect(vi.mocked(triggerSession)).toHaveBeenCalledWith(
          expect.objectContaining({
            taskDescription: expect.stringContaining("Fix the login bug"),
            baseBranch: "main",
          })
        );
      });

      it("ignores non-agent labels", async () => {
        const payload = { ...issuePayload, label: { name: "bug" } };
        const payloadStr = JSON.stringify(payload);
        const signature = signPayload(payloadStr, WEBHOOK_SECRET);

        await inject({
          method: "POST",
          url: "/v1/webhooks/github",
          payload,
          headers: {
            "x-github-event": "issues",
            "x-hub-signature-256": signature,
          },
        });

        expect(vi.mocked(triggerSession)).not.toHaveBeenCalled();
      });

      it("ignores non-labeled actions", async () => {
        const payload = { ...issuePayload, action: "opened" };
        const payloadStr = JSON.stringify(payload);
        const signature = signPayload(payloadStr, WEBHOOK_SECRET);

        await inject({
          method: "POST",
          url: "/v1/webhooks/github",
          payload,
          headers: {
            "x-github-event": "issues",
            "x-hub-signature-256": signature,
          },
        });

        expect(vi.mocked(triggerSession)).not.toHaveBeenCalled();
      });

      describe("model routing from IssueIntent", () => {
        const featurePayload = {
          ...issuePayload,
          issue: {
            ...issuePayload.issue,
            labels: [{ name: "agent" }, { name: "feature" }],
          },
        };

        it("passes routing context from intent to routeModelWithReason and forwards model to triggerSession", async () => {
          const mockIntent = {
            summary: "Implement new auth flow",
            acceptanceCriteria: ["Auth works"],
            estimatedScope: "large" as const,
            taskDescription: "Implement new auth flow with all context",
            affectedFiles: ["src/auth.ts", "src/middleware.ts"],
          };
          vi.mocked(extractIssueIntent).mockResolvedValueOnce(mockIntent);

          const mockCtx = {
            sourceFilePaths: ["src/auth.ts", "src/middleware.ts"],
            taskSignals: { tier: "complex" as const, domains: [], contextBundles: [] },
          };
          vi.mocked(intentToRoutingContext).mockReturnValueOnce(mockCtx);
          vi.mocked(routeModelWithReason).mockReturnValueOnce({
            tier: "opus",
            modelId: "claude-opus-4-8",
            reason: "Feature with complexity",
          });

          mockFetch.mockResolvedValueOnce({
            ok: true,
            json: async () => ({ permission: "write" }),
          } as Response);

          const payloadStr = JSON.stringify(featurePayload);
          const signature = signPayload(payloadStr, WEBHOOK_SECRET);

          await inject({
            method: "POST",
            url: "/v1/webhooks/github",
            payload: featurePayload,
            headers: {
              "x-github-event": "issues",
              "x-hub-signature-256": signature,
            },
          });

          expect(vi.mocked(intentToRoutingContext)).toHaveBeenCalledWith(mockIntent);
          expect(vi.mocked(routeModelWithReason)).toHaveBeenCalledWith(
            expect.objectContaining({ title: "Fix the login bug" }),
            mockCtx
          );
          expect(vi.mocked(triggerSession)).toHaveBeenCalledWith(
            expect.objectContaining({ model: "claude-opus-4-8" })
          );
        });

        it("falls back to regex-only routing (undefined context) when intent is null", async () => {
          vi.mocked(extractIssueIntent).mockResolvedValueOnce(null);
          vi.mocked(routeModelWithReason).mockReturnValueOnce({
            tier: "sonnet",
            modelId: "claude-sonnet-4-6",
            reason: "Default routing",
          });

          mockFetch.mockResolvedValueOnce({
            ok: true,
            json: async () => ({ permission: "write" }),
          } as Response);

          const payloadStr = JSON.stringify(issuePayload);
          const signature = signPayload(payloadStr, WEBHOOK_SECRET);

          await inject({
            method: "POST",
            url: "/v1/webhooks/github",
            payload: issuePayload,
            headers: {
              "x-github-event": "issues",
              "x-hub-signature-256": signature,
            },
          });

          expect(vi.mocked(intentToRoutingContext)).not.toHaveBeenCalled();
          expect(vi.mocked(routeModelWithReason)).toHaveBeenCalledWith(
            expect.objectContaining({ title: "Fix the login bug" }),
            undefined
          );
          expect(vi.mocked(triggerSession)).toHaveBeenCalledWith(
            expect.objectContaining({ model: "claude-sonnet-4-6" })
          );
        });
      });
    });

    describe("SSRF protection in collaborator permission check", () => {
      const makeIssuePayload = (repo: string, sender: string) => ({
        action: "labeled",
        label: { name: "agent" },
        issue: {
          number: 99,
          title: "SSRF test issue",
          body: "Test body",
          html_url: `https://github.com/${repo}/issues/99`,
          labels: [{ name: "agent" }],
        },
        repository: {
          full_name: repo,
          default_branch: "main",
        },
        sender: { login: sender, type: "User" },
      });

      it("rejects repository with path traversal (../../evil.com)", async () => {
        const payload = makeIssuePayload("../../evil.com", "alice");
        const payloadStr = JSON.stringify(payload);
        const signature = signPayload(payloadStr, WEBHOOK_SECRET);

        await inject({
          method: "POST",
          url: "/v1/webhooks/github",
          payload,
          headers: {
            "x-github-event": "issues",
            "x-hub-signature-256": signature,
          },
        });

        // Permission check should fail (returns false), so no session created
        expect(mockFetch).not.toHaveBeenCalled();
        expect(vi.mocked(triggerSession)).not.toHaveBeenCalled();
      });

      it("rejects repository with query string injection (evil.com/foo?)", async () => {
        const payload = makeIssuePayload("evil.com/foo?", "alice");
        const payloadStr = JSON.stringify(payload);
        const signature = signPayload(payloadStr, WEBHOOK_SECRET);

        await inject({
          method: "POST",
          url: "/v1/webhooks/github",
          payload,
          headers: {
            "x-github-event": "issues",
            "x-hub-signature-256": signature,
          },
        });

        expect(mockFetch).not.toHaveBeenCalled();
        expect(vi.mocked(triggerSession)).not.toHaveBeenCalled();
      });

      it("rejects username with path traversal (../evil)", async () => {
        const payload = makeIssuePayload("org/repo", "../evil");
        const payloadStr = JSON.stringify(payload);
        const signature = signPayload(payloadStr, WEBHOOK_SECRET);

        await inject({
          method: "POST",
          url: "/v1/webhooks/github",
          payload,
          headers: {
            "x-github-event": "issues",
            "x-hub-signature-256": signature,
          },
        });

        expect(mockFetch).not.toHaveBeenCalled();
        expect(vi.mocked(triggerSession)).not.toHaveBeenCalled();
      });

      it("rejects repository with URL scheme injection", async () => {
        const payload = makeIssuePayload("http://evil.com/x", "alice");
        const payloadStr = JSON.stringify(payload);
        const signature = signPayload(payloadStr, WEBHOOK_SECRET);

        await inject({
          method: "POST",
          url: "/v1/webhooks/github",
          payload,
          headers: {
            "x-github-event": "issues",
            "x-hub-signature-256": signature,
          },
        });

        expect(mockFetch).not.toHaveBeenCalled();
        expect(vi.mocked(triggerSession)).not.toHaveBeenCalled();
      });

      it("rejects username with encoded characters (%2F)", async () => {
        const payload = makeIssuePayload("org/repo", "alice%2F..%2Fevil");
        const payloadStr = JSON.stringify(payload);
        const signature = signPayload(payloadStr, WEBHOOK_SECRET);

        await inject({
          method: "POST",
          url: "/v1/webhooks/github",
          payload,
          headers: {
            "x-github-event": "issues",
            "x-hub-signature-256": signature,
          },
        });

        expect(mockFetch).not.toHaveBeenCalled();
        expect(vi.mocked(triggerSession)).not.toHaveBeenCalled();
      });

      it("allows valid repository and username with hyphens and dots", async () => {
        mockFetch.mockResolvedValueOnce({
          ok: true,
          json: async () => ({ permission: "write" }),
        } as Response);

        const payload = makeIssuePayload("my-org.corp/my-repo.js", "alice-bob.dev");
        const payloadStr = JSON.stringify(payload);
        const signature = signPayload(payloadStr, WEBHOOK_SECRET);

        await inject({
          method: "POST",
          url: "/v1/webhooks/github",
          payload,
          headers: {
            "x-github-event": "issues",
            "x-hub-signature-256": signature,
          },
        });

        // Valid inputs should reach the GitHub API
        expect(mockFetch).toHaveBeenCalledWith(
          "https://api.github.com/repos/my-org.corp/my-repo.js/collaborators/alice-bob.dev/permission",
          expect.objectContaining({
            headers: expect.objectContaining({
              Authorization: expect.stringContaining("Bearer"),
            }),
          })
        );
      });
    });

    describe("PR comment event", () => {
      const commentPayload = {
        action: "created",
        comment: {
          body: "/agent fix the failing test",
          html_url: "https://github.com/org/repo/pull/10#issuecomment-1",
          user: { login: "alice" },
        },
        issue: {
          number: 10,
          title: "Add user auth",
          html_url: "https://github.com/org/repo/pull/10",
          pull_request: { url: "https://api.github.com/repos/org/repo/pulls/10" },
        },
        repository: {
          full_name: "org/repo",
          default_branch: "main",
        },
        sender: { login: "alice", type: "User" },
      };

      it("creates a session from /agent command in PR comment", async () => {
        mockFetch.mockResolvedValueOnce({
          ok: true,
          json: async () => ({ permission: "write" }),
        } as Response);

        const payloadStr = JSON.stringify(commentPayload);
        const signature = signPayload(payloadStr, WEBHOOK_SECRET);

        const response = await inject({
          method: "POST",
          url: "/v1/webhooks/github",
          payload: commentPayload,
          headers: {
            "x-github-event": "issue_comment",
            "x-hub-signature-256": signature,
          },
        });

        expect(response.statusCode).toBe(200);
        expect(vi.mocked(triggerSession)).toHaveBeenCalledWith(
          expect.objectContaining({
            taskDescription: expect.stringContaining("fix the failing test"),
          })
        );
      });

      it("ignores comments without /agent command", async () => {
        const payload = {
          ...commentPayload,
          comment: { ...commentPayload.comment, body: "LGTM!" },
        };
        const payloadStr = JSON.stringify(payload);
        const signature = signPayload(payloadStr, WEBHOOK_SECRET);

        await inject({
          method: "POST",
          url: "/v1/webhooks/github",
          payload,
          headers: {
            "x-github-event": "issue_comment",
            "x-hub-signature-256": signature,
          },
        });

        expect(vi.mocked(triggerSession)).not.toHaveBeenCalled();
      });

      it("ignores comments on regular issues (not PRs)", async () => {
        const payload = {
          ...commentPayload,
          issue: { ...commentPayload.issue, pull_request: undefined },
        };
        const payloadStr = JSON.stringify(payload);
        const signature = signPayload(payloadStr, WEBHOOK_SECRET);

        await inject({
          method: "POST",
          url: "/v1/webhooks/github",
          payload,
          headers: {
            "x-github-event": "issue_comment",
            "x-hub-signature-256": signature,
          },
        });

        expect(vi.mocked(triggerSession)).not.toHaveBeenCalled();
      });
    });

    describe("check run event (CI retry)", () => {
      const checkRunPayload = {
        action: "completed",
        check_run: {
          conclusion: "failure",
          name: "test",
          head_sha: "abc123",
          check_suite: {
            head_branch: "agent/fix-login-bug",
          },
        },
        repository: {
          full_name: "org/repo",
          default_branch: "main",
        },
      };

      it("creates a retry session for failed CI on agent branch (below limit)", async () => {
        vi.mocked(sessionService.countCiRetries).mockResolvedValueOnce(0);

        const payloadStr = JSON.stringify(checkRunPayload);
        const signature = signPayload(payloadStr, WEBHOOK_SECRET);

        const response = await inject({
          method: "POST",
          url: "/v1/webhooks/github",
          payload: checkRunPayload,
          headers: {
            "x-github-event": "check_run",
            "x-hub-signature-256": signature,
          },
        });

        expect(response.statusCode).toBe(200);
        expect(vi.mocked(sessionService.countCiRetries)).toHaveBeenCalledWith(
          "agent/fix-login-bug"
        );
        expect(vi.mocked(triggerSession)).toHaveBeenCalledWith(
          expect.objectContaining({
            taskDescription: expect.stringContaining("[CI Retry 1/3]"),
          })
        );
      });

      it("skips retry when at max retries limit", async () => {
        vi.mocked(sessionService.countCiRetries).mockResolvedValueOnce(3);

        const payloadStr = JSON.stringify(checkRunPayload);
        const signature = signPayload(payloadStr, WEBHOOK_SECRET);

        await inject({
          method: "POST",
          url: "/v1/webhooks/github",
          payload: checkRunPayload,
          headers: {
            "x-github-event": "check_run",
            "x-hub-signature-256": signature,
          },
        });

        expect(vi.mocked(triggerSession)).not.toHaveBeenCalled();
      });

      it("skips retry when above max retries limit", async () => {
        vi.mocked(sessionService.countCiRetries).mockResolvedValueOnce(5);

        const payloadStr = JSON.stringify(checkRunPayload);
        const signature = signPayload(payloadStr, WEBHOOK_SECRET);

        await inject({
          method: "POST",
          url: "/v1/webhooks/github",
          payload: checkRunPayload,
          headers: {
            "x-github-event": "check_run",
            "x-hub-signature-256": signature,
          },
        });

        expect(vi.mocked(triggerSession)).not.toHaveBeenCalled();
      });

      it("ignores non-agent branches", async () => {
        const payload = {
          ...checkRunPayload,
          check_run: {
            ...checkRunPayload.check_run,
            check_suite: { head_branch: "feature/something" },
          },
        };
        const payloadStr = JSON.stringify(payload);
        const signature = signPayload(payloadStr, WEBHOOK_SECRET);

        await inject({
          method: "POST",
          url: "/v1/webhooks/github",
          payload: payload,
          headers: {
            "x-github-event": "check_run",
            "x-hub-signature-256": signature,
          },
        });

        expect(vi.mocked(triggerSession)).not.toHaveBeenCalled();
      });

      it("ignores successful check runs", async () => {
        const payload = {
          ...checkRunPayload,
          check_run: {
            ...checkRunPayload.check_run,
            conclusion: "success",
          },
        };
        const payloadStr = JSON.stringify(payload);
        const signature = signPayload(payloadStr, WEBHOOK_SECRET);

        await inject({
          method: "POST",
          url: "/v1/webhooks/github",
          payload: payload,
          headers: {
            "x-github-event": "check_run",
            "x-hub-signature-256": signature,
          },
        });

        expect(vi.mocked(triggerSession)).not.toHaveBeenCalled();
      });
    });

    describe("prompt acknowledgement + delivery dedup", () => {
      const issuePayload = {
        action: "labeled",
        label: { name: "agent" },
        issue: {
          number: 42,
          title: "Fix the login bug",
          body: "The login page throws a 500 error",
          html_url: "https://github.com/org/repo/issues/42",
          labels: [{ name: "agent" }, { name: "bug" }],
        },
        repository: {
          full_name: "org/repo",
          default_branch: "main",
        },
        sender: { login: "collaborator", type: "User" },
      };

      it("acknowledges 200 before the intent-extraction LLM call resolves", async () => {
        let resolveIntent!: (value: null) => void;
        const pendingIntent = new Promise<null>((resolve) => {
          resolveIntent = resolve;
        });
        vi.mocked(extractIssueIntent).mockReturnValueOnce(pendingIntent);
        mockFetch.mockResolvedValueOnce({
          ok: true,
          json: async () => ({ permission: "write" }),
        } as Response);

        const payloadStr = JSON.stringify(issuePayload);
        const signature = signPayload(payloadStr, WEBHOOK_SECRET);

        const response = await inject({
          method: "POST",
          url: "/v1/webhooks/github",
          payload: issuePayload,
          headers: {
            "x-github-event": "issues",
            "x-hub-signature-256": signature,
            "x-github-delivery": "delivery-returns-before-llm",
          },
        });

        // The route acknowledged already — the detached work (which awaits
        // extractIssueIntent, then triggerSession) has not run yet.
        expect(response.statusCode).toBe(200);
        expect(JSON.parse(response.body)).toEqual({ received: true });
        expect(vi.mocked(triggerSession)).not.toHaveBeenCalled();

        // Let the detached work finish and confirm it still completes.
        resolveIntent(null);
        await vi.waitFor(() => expect(vi.mocked(triggerSession)).toHaveBeenCalled());
      });

      it("creates exactly one session on a first delivery", async () => {
        mockFetch.mockResolvedValueOnce({
          ok: true,
          json: async () => ({ permission: "write" }),
        } as Response);

        const payloadStr = JSON.stringify(issuePayload);
        const signature = signPayload(payloadStr, WEBHOOK_SECRET);

        const response = await inject({
          method: "POST",
          url: "/v1/webhooks/github",
          payload: issuePayload,
          headers: {
            "x-github-event": "issues",
            "x-hub-signature-256": signature,
            "x-github-delivery": "delivery-first",
          },
        });

        expect(response.statusCode).toBe(200);
        await vi.waitFor(() => expect(vi.mocked(triggerSession)).toHaveBeenCalledTimes(1));
      });

      it("treats a replayed x-github-delivery as a no-op — no second session", async () => {
        mockFetch.mockResolvedValue({
          ok: true,
          json: async () => ({ permission: "write" }),
        } as Response);

        const payloadStr = JSON.stringify(issuePayload);
        const signature = signPayload(payloadStr, WEBHOOK_SECRET);
        const headers = {
          "x-github-event": "issues",
          "x-hub-signature-256": signature,
          "x-github-delivery": "delivery-replayed",
        };

        const first = await inject({
          method: "POST",
          url: "/v1/webhooks/github",
          payload: issuePayload,
          headers,
        });
        expect(first.statusCode).toBe(200);
        await vi.waitFor(() => expect(vi.mocked(triggerSession)).toHaveBeenCalledTimes(1));

        // Redelivery of the exact same x-github-delivery id.
        const replay = await inject({
          method: "POST",
          url: "/v1/webhooks/github",
          payload: issuePayload,
          headers,
        });

        expect(replay.statusCode).toBe(200);
        expect(JSON.parse(replay.body)).toEqual({ received: true });
        // Dedup check is synchronous before any dispatch — no need to wait.
        expect(vi.mocked(triggerSession)).toHaveBeenCalledTimes(1);
      });

      it("logs, rather than losing, an error thrown by the detached handler", async () => {
        mockFetch.mockResolvedValueOnce({
          ok: true,
          json: async () => ({ permission: "write" }),
        } as Response);
        vi.mocked(triggerSession).mockRejectedValueOnce(new Error("triggerSession boom"));
        const logErrorSpy = vi.spyOn(app.log, "error");
        onTestFinished(() => logErrorSpy.mockRestore());

        const payloadStr = JSON.stringify(issuePayload);
        const signature = signPayload(payloadStr, WEBHOOK_SECRET);

        const response = await inject({
          method: "POST",
          url: "/v1/webhooks/github",
          payload: issuePayload,
          headers: {
            "x-github-event": "issues",
            "x-hub-signature-256": signature,
            "x-github-delivery": "delivery-error",
          },
        });

        // Detached failure must not surface as a failed delivery.
        expect(response.statusCode).toBe(200);
        await vi.waitFor(() => expect(logErrorSpy).toHaveBeenCalled());
      });
    });

    it("returns 200 for unhandled event types", async () => {
      const payload = { action: "created" };
      const payloadStr = JSON.stringify(payload);
      const signature = signPayload(payloadStr, WEBHOOK_SECRET);

      const response = await inject({
        method: "POST",
        url: "/v1/webhooks/github",
        payload,
        headers: {
          "x-github-event": "push",
          "x-hub-signature-256": signature,
        },
      });

      expect(response.statusCode).toBe(200);
      expect(JSON.parse(response.body)).toEqual({ received: true });
    });

    describe("malformed webhook payloads", () => {
      it("skips an issues payload missing required fields instead of throwing on the cast", async () => {
        const malformedPayload = {
          action: "labeled",
          label: { name: "agent" },
          issue: {
            number: 42,
            title: "Fix the login bug",
            body: "The login page throws a 500 error",
            html_url: "https://github.com/org/repo/issues/42",
            labels: [{ name: "agent" }],
          },
          sender: { login: "collaborator", type: "User" },
          // repository is missing entirely — the cast lets handleIssueEvent
          // read event.repository.full_name and throw before this fire's fix.
        };
        const logWarnSpy = vi.spyOn(app.log, "warn");
        onTestFinished(() => logWarnSpy.mockRestore());

        const payloadStr = JSON.stringify(malformedPayload);
        const signature = signPayload(payloadStr, WEBHOOK_SECRET);

        const response = await inject({
          method: "POST",
          url: "/v1/webhooks/github",
          payload: malformedPayload,
          headers: {
            "x-github-event": "issues",
            "x-hub-signature-256": signature,
          },
        });

        expect(response.statusCode).toBe(200);
        await vi.waitFor(() =>
          expect(logWarnSpy).toHaveBeenCalledWith(
            expect.objectContaining({ eventType: "issues" }),
            expect.stringContaining("Malformed")
          )
        );
        expect(vi.mocked(triggerSession)).not.toHaveBeenCalled();
      });

      it("skips an issue_comment payload missing required fields instead of throwing on the cast", async () => {
        const malformedPayload = {
          action: "created",
          comment: { user: { login: "collaborator" } },
          issue: { number: 7, pull_request: { url: "https://api.github.com/x" } },
          repository: { full_name: "org/repo", default_branch: "main" },
        };
        const logWarnSpy = vi.spyOn(app.log, "warn");
        onTestFinished(() => logWarnSpy.mockRestore());

        const payloadStr = JSON.stringify(malformedPayload);
        const signature = signPayload(payloadStr, WEBHOOK_SECRET);

        const response = await inject({
          method: "POST",
          url: "/v1/webhooks/github",
          payload: malformedPayload,
          headers: {
            "x-github-event": "issue_comment",
            "x-hub-signature-256": signature,
          },
        });

        expect(response.statusCode).toBe(200);
        await vi.waitFor(() =>
          expect(logWarnSpy).toHaveBeenCalledWith(
            expect.objectContaining({ eventType: "issue_comment" }),
            expect.stringContaining("Malformed")
          )
        );
        expect(vi.mocked(triggerSession)).not.toHaveBeenCalled();
      });

      it("skips a check_run payload missing required fields instead of throwing on the cast", async () => {
        const malformedPayload = {
          action: "completed",
          check_run: { conclusion: "failure" },
          repository: { full_name: "org/repo", default_branch: "main" },
        };
        const logWarnSpy = vi.spyOn(app.log, "warn");
        onTestFinished(() => logWarnSpy.mockRestore());

        const payloadStr = JSON.stringify(malformedPayload);
        const signature = signPayload(payloadStr, WEBHOOK_SECRET);

        const response = await inject({
          method: "POST",
          url: "/v1/webhooks/github",
          payload: malformedPayload,
          headers: {
            "x-github-event": "check_run",
            "x-hub-signature-256": signature,
          },
        });

        expect(response.statusCode).toBe(200);
        await vi.waitFor(() =>
          expect(logWarnSpy).toHaveBeenCalledWith(
            expect.objectContaining({ eventType: "check_run" }),
            expect.stringContaining("Malformed")
          )
        );
        expect(vi.mocked(triggerSession)).not.toHaveBeenCalled();
      });
    });

    it("caps repeated github webhook calls with a 429 (max: 20/minute)", async () => {
      // github[js/missing-rate-limiting] regression coverage — restrictive
      // limit for a high-impact webhook (see webhooks.ts). Use an unhandled
      // event type so every request resolves the same way (200) without
      // extra mocking.
      const payload = { action: "created" };
      const payloadStr = JSON.stringify(payload);
      const signature = signPayload(payloadStr, WEBHOOK_SECRET);

      const post = () =>
        inject({
          method: "POST",
          url: "/v1/webhooks/github",
          remoteAddress: "10.99.99.99",
          payload,
          headers: {
            "x-github-event": "push",
            "x-hub-signature-256": signature,
          },
        });

      const GITHUB_WEBHOOK_RATE_LIMIT_MAX = 20;
      const codes: number[] = [];
      for (let i = 0; i < GITHUB_WEBHOOK_RATE_LIMIT_MAX + 1; i++) {
        codes.push((await post()).statusCode);
      }

      expect(codes.slice(0, GITHUB_WEBHOOK_RATE_LIMIT_MAX)).not.toContain(429);
      expect(codes.at(-1)).toBe(429);
    });
  });
});
