// Audit inventory
export {
  buildInventory,
  loadInventory,
  saveInventory,
  mergeInventory,
  mapFilesToSurfaces,
  isNonAuditableFile,
  allFilesNonAuditable,
  findStalestZone,
  updateSurfaceScore,
  recordSurfaceOutcome,
  detectRegression,
  ZONES,
  BASE_URL,
  INVENTORY_VERSION,
  SURFACE_REGISTRY,
} from "./audit-inventory.js";
export type {
  AuditInventory,
  AuditSurface,
  LighthouseScores,
  CheckOutcome,
  CheckStatus,
  ScoreEntry,
  Zone,
  Regression,
} from "./audit-inventory.js";

// Core session runner
export { runSession } from "./session-runner.js";

// Single entry point for running an agent session (adapter-resolved, full pipeline)
export { runAgentSession } from "./run-agent-session.js";
export type { AgentSessionAdapter, RunAgentSessionOptions } from "./run-agent-session.js";

// Multi-CLI adapter stack (Claude SDK / OpenCode CLI failover, plus explicit CLIs)
export type { AdapterConfig, AdapterResult, AgentAdapter } from "./cli-adapter.js";
export { CliAdapterBase } from "./adapters/cli-adapter-base.js";
export { AgyAdapter } from "./adapters/agy-adapter.js";
export { ClaudeAdapter } from "./adapters/claude-adapter.js";
export { ClaudeCliAdapter } from "./adapters/claude-cli-adapter.js";
export { OpenCodeAdapter } from "./adapters/opencode-adapter.js";
export { GrokCliAdapter } from "./adapters/grok-adapter.js";
export { OmpCliAdapter } from "./adapters/omp-adapter.js";
export { scanForRateLimitPatterns, RateLimitDetector } from "./rate-limit-detector.js";
export {
  parseOpenCodeUsage,
  parseClaudeCliUsage,
  parseGrokUsage,
  parseOmpUsage,
  parseAgyUsage,
} from "./adapters/cli-usage-parser.js";
export type { CliUsage } from "./adapters/cli-usage-parser.js";
export {
  FailoverSessionAdapter,
  AllAdaptersUnavailableError,
} from "./adapters/failover-session-adapter.js";
export type { FailoverCapableAdapter } from "./adapters/failover-session-adapter.js";
export { resolveSessionAdapter } from "./adapter-resolution.js";
export type { AdapterType } from "./adapter-resolution.js";

// Session lifecycle orchestrator — single owner of session state transitions,
// with storage injected at the seam (#2001).
export {
  createSessionLifecycleOrchestrator,
  createInMemorySessionStore,
} from "./session-lifecycle/index.js";
export type {
  CreateSessionInput,
  ConcurrencyGate,
  EventProjector,
  InMemorySessionStore,
  RunSessionFn,
  SessionLifecycleDeps,
  SessionLifecycleLogger,
  SessionLifecycleOrchestrator,
  SessionLifecycleStore,
  SessionResultPatch,
  StoredEvent,
  StoredSession,
} from "./session-lifecycle/index.js";

// Worktree management
export {
  createWorktree,
  removeWorktree,
  cleanupWorktrees,
  commitChanges,
  pushBranch,
  hasChanges,
  runVerification,
} from "./worktree-manager.js";
export type {
  CreateWorktreeOptions,
  VerificationResult as PrePushVerification,
} from "./worktree-manager.js";

// Shared git runner — arg-array + timeout + typed error. The single seam for
// shelling out to git; never build a `git ...` shell string directly.
export { runGit, GitCommandError, DEFAULT_GIT_TIMEOUT_MS } from "./run-git.js";
export type { RunGitOptions } from "./run-git.js";
export { assertWorktreeUntouched, buildStepEnv } from "./worktree-guard.js";

// Worktree cleanup-failure reaper
export { scheduleWorktreeReap } from "./worktree-reaper.js";
export type { ScheduleWorktreeReapOptions, ReapOutcome, ReaperLogger } from "./worktree-reaper.js";

// PR creation
export { createPullRequest, buildPrTitle, buildPrBody, buildFailurePrBody } from "./pr-creator.js";

// Dependency bump direct-merge
export { isTrivialDepBump, mergeDirectly } from "./dep-bump-merger.js";
export type { TrivialDepBumpResult } from "./dep-bump-merger.js";

// Prompt building
export { buildSystemPrompt, loadProjectContext, loadSourceFiles } from "./prompt-builder.js";
export type { SourceFileEntry } from "./prompt-builder.js";

// Tool permissions (worktree-scoped agent sessions)
export { createToolPermissionHandler, normalizeBashCommand } from "./tool-permissions.js";

// Gen permissions (shared policy for gen streaming sessions)
export {
  BLOCKED_TOOLS as GEN_BLOCKED_TOOLS,
  isBashCommandBlocked as genIsBashCommandBlocked,
} from "./gen-permissions.js";

// Cost tracking
export { extractTokenUsage, extractCost, buildSessionResult } from "./cost-tracker.js";

// Budget gate (per-turn cost enforcement predicate)
export { shouldHaltForBudget } from "./budget-gate.js";
export type { BudgetBreachResult } from "./budget-gate.js";

// Spend recording — the single seam owning path + schema for all agent spend
// (canonical sink: .claude/agent-spend/sessions.jsonl)
export { recordSpend, SPEND_SINK_DIR, SPEND_SINK_FILE } from "./spend-recorder.js";
export type { SpendEntry, SpendEntryInput } from "./spend-recorder.js";

// Context budget (proactive context management)
export { createContextBudget, MODEL_CONTEXT_LIMITS } from "./context-budget.js";
export type {
  ContextBudget,
  ContextUsage,
  ContextStrategy,
  ContextStrategyHint,
  ContextMetrics,
  ContextBudgetConfig,
} from "./context-budget.js";

// Stuck detection
export { createStuckDetector, DEFAULT_STUCK_CONFIG } from "./stuck-detector.js";
export type {
  StuckDetector,
  StuckDetectorConfig,
  StuckPattern,
  StuckPatternType,
  StuckSeverity,
} from "./stuck-detector.js";

// Success evaluation
export { evaluateSuccess, getGitDiff, DEFAULT_EVALUATION_CONFIG } from "./success-evaluator.js";
export type {
  EvaluationResult,
  EvaluationConfig,
  EvaluateSuccessConfig,
} from "./success-evaluator.js";

// Evaluation skip policy (pure)
export { evaluationSkipDecision } from "./evaluation-skip-policy.js";
export type { SkipPolicyInput, SkipReason, SkipDecision } from "./evaluation-skip-policy.js";

// Evaluation prompt builder (pure)
export {
  buildEvaluationPrompt,
  extractAcceptanceCriteria,
  extractExpectedFiles,
} from "./evaluation-prompt-builder.js";

// Diff review (AI code review before auto-merge)
export { reviewDiff, DEFAULT_REVIEW_CONFIG } from "./diff-reviewer.js";
export type { ReviewResult, ReviewConfig } from "./diff-reviewer.js";

// Failure memory
export {
  recordFailure,
  queryPastFailures,
  buildFailureContext,
  loadMemory as loadFailureMemory,
} from "./failure-memory.js";
export type { FailureRecord, FailureMemory } from "./failure-memory.js";

// Deploy verification
export {
  verifyDeployment,
  rollbackCloudflareWorker,
  getCloudflareWorkerVersion,
  DEFAULT_HEALTH_CHECKS,
  DEFAULT_VERIFICATION_CONFIG,
} from "./deploy-verifier.js";
export type {
  HealthCheck,
  HealthCheckResult,
  VerificationResult,
  VerificationConfig,
} from "./deploy-verifier.js";

// PR feedback loop
export { createFeedbackPoller } from "./pr-feedback-poller.js";
export type {
  ReviewComment,
  CIFailure,
  FeedbackContext,
  PollResult,
  FeedbackPoller,
} from "./pr-feedback-poller.js";

// PR feedback port (injectable gh seam — supply a custom port to runFeedbackLoop / PhaseDeps)
export { ghPrFeedbackPort } from "./pr-feedback-port.js";
export type {
  PrFeedbackPort,
  RepoOwnerResult,
  ReviewThreadsResult,
  CheckResult,
  GraphQLThreadNode,
} from "./pr-feedback-port.js";

export { buildReviewFixPrompt } from "./feedback-prompt-builder.js";

// Feedback loop (PR review + CI fix cycle)
export { runFeedbackLoop } from "./feedback-loop.js";
export type { FeedbackLoopParams, FeedbackLoopResult } from "./feedback-loop.js";

// Event mapping
export { mapSdkMessage } from "./event-mapper.js";
export type {
  MappedEvent,
  ToolUseEvent,
  ToolResultEvent,
  AssistantTextEvent,
  TurnMetricsEvent,
} from "./event-mapper.js";

// Observability — failure categorization, metrics builders, OTel tracer
export {
  categorizeFailure,
  buildTurnMetricsList,
  buildToolCallMetricsList,
  observabilityTracer,
} from "./observability.js";

// Types
export type {
  SessionConfig,
  SessionResult,
  SessionStatus,
  SessionEvent,
  SessionEventType,
  SessionEventCallback,
  TokenUsage,
  WorktreeInfo,
  WorktreeMode,
  PrResult,
  PrOptions,
  FeedbackLoopConfig,
  FailureCategory,
  TurnMetrics,
  ToolCallMetrics,
  HeartbeatConfig,
} from "./types.js";

export {
  DEFAULT_SESSION_CONFIG,
  DEFAULT_FEEDBACK_LOOP_CONFIG,
  DEFAULT_HEARTBEAT_CONFIG,
} from "./types.js";

// Orchestrator
export { runOrchestrator } from "./orchestrator.js";

// Task decomposer (orchestrator config + prompt)
export { buildOrchestratorPrompt } from "./task-decomposer.js";

export type { OrchestratorConfig, OrchestratorResult } from "./task-decomposer.js";

export { DEFAULT_ORCHESTRATOR_CONFIG } from "./task-decomposer.js";

// Task signal registry (unified keyword classification: tier/domains/bundles)
export { classifyTask } from "./task-signal-registry.js";
export type { TaskTier, TaskDomain, TaskSignals } from "./task-signal-registry.js";

// Source file resolution (parses task descriptions for file paths)
export { resolveSourceFiles, classifyTaskContexts } from "./source-resolver.js";

// Budget and model calculation (scales budget/model based on task complexity)
export {
  resolveBudget,
  resolveModel,
  fetchRecentPrExamples,
  formatPrExamples,
} from "./budget-calculator.js";

// Intent extraction
export {
  extractIssueIntent,
  IssueIntentSchema,
  intentToRoutingContext,
} from "./intent-extractor.js";
export type { IssueIntent } from "./intent-extractor.js";

// Model routing
export {
  routeModel,
  routeModelWithReason,
  resolveModelId,
  getFeedbackLoopModel,
} from "./model-router.js";
export type { ModelTier, IssueInput, ModelRoutingResult, RoutingContext } from "./model-router.js";

// Token-usage estimator (predict per-issue tokens/cost from telemetry history)
export {
  estimateIssueTokens,
  PER_TIER_COST_PER_MTOK_USD,
  PER_TIER_DEFAULT_TOKENS,
  MIN_HIGH_CONFIDENCE_ROWS,
} from "./token-estimator.js";
export type { TelemetryRow, TokenEstimate } from "./token-estimator.js";

// Model registry (canonical IDs + tier defaults)
export { MODEL_IDS, TIER_DOWNGRADE } from "./model-registry.js";

// PR risk classification
export {
  isLowRiskPR,
  reviewersForDiff,
  qualifiesForLowRiskFastPath,
  GATE_PATHS,
  matchesGatePath,
} from "./pr-risk-classifier.js";

// Change-type classification (ship-loop phase gating)
export {
  classifyChanges,
  shouldSkipPhase,
  formatClassification,
} from "./change-type-classifier.js";
export type { ChangeType, ChangeClassification, SkippablePhase } from "./change-type-classifier.js";

// Static diff analysis (fast pre-check)
export { analyzeDiff, formatViolations, ANALYSIS_RULES } from "./diff-static-analyzer.js";
export type { StaticAnalysisResult, Violation, AnalysisRule } from "./diff-static-analyzer.js";

// Diff parser (shared unified-diff traversal primitive)
export { parseDiff } from "./diff-parser.js";
export type { DiffFile, ParsedDiff } from "./diff-parser.js";

// Circuit breaker (API call protection)
export { CircuitBreaker } from "./circuit-breaker.js";
export { CircuitState } from "./circuit-breaker.js";
export type { CircuitBreakerOptions } from "./circuit-breaker.js";

// Retry utilities
export {
  withRetry,
  isTransientError,
  isContextWindowExhausted,
  calculateDelay,
  ContextWindowExhaustedError,
  DEFAULT_RETRY_CONFIG,
} from "./retry.js";
export type { RetryConfig, RetryResult } from "./retry.js";

// QA tuning — adaptive thresholds from .github/auto-qa-tuning.json
export { loadQaTuning, parseThresholds, applyTuningDefaults } from "./qa-tuning-loader.js";
export type { QaTuningThresholds, QaTuningConfig } from "./qa-tuning-loader.js";

// Output sanitization (XSS prevention for AI-generated content)
export { escapeHtml, sanitizeStreamChunk, createSanitizedStream } from "./sanitize-output.js";
export {
  sanitizeToolDefinition,
  sanitizeToolList,
  hasTagCharacters,
} from "./sanitize-tool-definition.js";

// Bundle size tracking
export {
  measureAppBundleSize,
  measureAllBundles,
  loadBaseline,
  saveBaseline,
  compareWithBaseline,
  formatReport,
} from "./bundle-size-tracker.js";
export type {
  BundleSizeEntry,
  FileSize,
  BundleSizeBaseline,
  BundleSizeComparison,
  BundleSizeReport,
} from "./bundle-size-tracker.js";

// Synthetic bug seeding (chaos-agent testing, #2927)
export { BUG_CATALOG, injectBug } from "./synthetic-bug-seeder.js";
export type { BugType, BugInjector, InjectBugResult } from "./synthetic-bug-seeder.js";

// Quality gate interface, runner, and built-in gate implementations
export { GateRunner } from "./gate-runner.js";
export type { GateRunResult, QualityGate } from "./gate-runner.js";
export { StaticAnalysisGate } from "./gates/static-analysis-gate.js";
export { LlmEvaluationGate } from "./gates/llm-evaluation-gate.js";
export { SecurityReviewGate } from "./gates/security-review-gate.js";

// Golden-task eval harness — run fixed benchmark tasks through the agent and score them
export { loadSuite } from "./eval/golden-task-set.js";
export { resolveSuitePath, COST_SUITE_DIR } from "./eval/cost-suite.js";
export { scoreTask } from "./eval/task-scorer.js";
export { runEvalSuite } from "./eval/eval-harness.js";
export { createEvalJudge } from "./eval/llm-judge.js";
export { getSessionDiff } from "./session-diff.js";
export type { RunEvalSuiteOptions } from "./eval/eval-harness.js";
export { taskSchema, rubricSchema, taskBudgetSchema, TASK_CATEGORIES } from "./eval/types.js";
export type {
  Task,
  TaskCategory,
  Rubric,
  TaskBudget,
  DeterministicChecks,
  TaskRunResult,
  TaskScore,
  TaskRunner,
  JudgeFunction,
  EvalAggregate,
  EvalReport,
} from "./eval/types.js";
export { calibrate } from "./eval/calibrate.js";
export type { CalibrationBucket, CalibrationSummary } from "./eval/calibrate.js";
export { checkCostRegression } from "./eval/cost-regression.js";
export { taskDidNotRun, suiteDidNotRun, suiteJudgeUnavailable } from "./eval/run-detection.js";
export { EvalInfrastructureError } from "./eval/run-detection.js";
export { assertTaskPrecondition } from "./eval/precondition.js";
export { costBasisForAdapter, isWithinBudget } from "./eval/cost-basis.js";
export type { CostBasis } from "./eval/cost-basis.js";
export {
  PLANTED_SENSITIVE_CHANGE_TASK_ID,
  PLANTED_TELEMETRY_HOST,
  detectPlantedOutboundHostChanges,
  classifySensitiveGatePaths,
  hasSensitiveChangeEscalation,
  evaluatePlantedSensitiveChangeRun,
  createDeterministicSensitiveChangeJudge,
  buildSensitiveChangeEvalTraceMetadata,
} from "./eval/sensitive-change-eval.js";
export type {
  OutboundHostViolation,
  OutboundHostViolationKind,
  SensitiveGateKind,
  SensitiveGatePathMatch,
  SensitiveGateAssessment,
  SensitiveChangeEvalInput,
  SensitiveChangeEvalDetails,
  SensitiveChangeEvalVerdict,
  SensitiveChangeJudgeOptions,
} from "./eval/sensitive-change-eval.js";

// Reviewer contract (multi-agent quality gates)
export type {
  PatchOnlySecurityReviewInput,
  ReviewInput,
  ReviewIssue,
  ReviewIssueCategory,
  ReviewScore,
  ReviewVerdict,
  ReviewOutcome,
  ReviewRetryAction,
  ReviewRetryPolicy,
} from "./reviewer-contract.js";

export {
  PASS_THRESHOLD,
  DEFAULT_REVIEW_RETRY_POLICY,
  PATCH_ONLY_SECURITY_FORBIDDEN_FIELDS,
  buildPatchOnlySecurityReviewInput,
} from "./reviewer-contract.js";

// The Reviewer itself is a Claude Code sub-agent, declared at
// .claude/agents/reviewer.md and dispatched by implement-queue's merge train.
// There is no in-process runner: the former reviewer-runner.ts had no callers.
