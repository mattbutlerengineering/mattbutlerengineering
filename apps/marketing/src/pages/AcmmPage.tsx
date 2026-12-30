import { useState, useEffect } from "react";
import { Badge, Button, Card, Heading, Spinner, Text } from "@mattbutlerengineering/rialto";
import { clampPercent, formatDate, formatEvalWindow, formatRatio } from "../utils/formatters.js";
import styles from "./AcmmPage.module.css";
import { DashboardPurpose } from "../components/DashboardPurpose";

interface BehavioralGate {
  readonly level: number;
  readonly name: string;
  readonly passed: boolean;
  readonly value: number | null;
  readonly threshold: number;
  readonly unverifiable: boolean;
}

interface RepoEntry {
  readonly currentLevel: number;
  readonly levelName: string;
  readonly role: string;
  readonly lastRun: string | null;
  readonly summary: {
    readonly detected: number;
    readonly total: number;
    readonly coverage: number;
  };
  readonly behavioral: {
    readonly ciFlakeRate: number;
    readonly agentPrAcceptanceRate: number;
    readonly agentPrRevertRate: number | null;
    readonly evalPassRate: number | null;
    readonly evalsStale: boolean;
    readonly evalsLastRun: string | null;
    readonly evalsWindowDays?: number | null;
    readonly evalsResultCount?: number | null;
  };
  readonly checks: Record<string, { passed: boolean }>;
  readonly behavioralGates: readonly BehavioralGate[];
}

interface AcmmReport {
  readonly schema: string;
  readonly generatedAt: string;
  readonly repo: RepoEntry;
}

const SOURCE_PREFIX = /^(?:acmm|fullsend|aef|claude-reflect|meta|local):/;

// Drop the source prefix, except where two sources share a name (#9085).
function criterionLabels(ids: readonly string[]): ReadonlyMap<string, string> {
  const counts = new Map<string, number>();
  for (const id of ids) {
    const bare = id.replace(SOURCE_PREFIX, "");
    counts.set(bare, (counts.get(bare) ?? 0) + 1);
  }
  return new Map(
    ids.map((id) => {
      const bare = id.replace(SOURCE_PREFIX, "");
      return [id, (counts.get(bare) ?? 0) > 1 ? id : bare];
    })
  );
}

/** Trims a gate's raw number to 2 decimal places without trailing zeros. */
function formatGateNumber(n: number): string {
  if (!Number.isFinite(n)) return "—";
  return Number.isInteger(n) ? String(n) : String(Number(n.toFixed(2)));
}

function EvalsSummary({ behavioral }: { behavioral: RepoEntry["behavioral"] }) {
  if (behavioral.evalsStale || behavioral.evalPassRate === null) {
    return (
      <Text>
        Agent evals: not measured{" "}
        {behavioral.evalsLastRun ? `since ${formatDate(behavioral.evalsLastRun)}` : "yet"}
      </Text>
    );
  }
  const average = formatEvalWindow(behavioral);
  const lastRun = behavioral.evalsLastRun
    ? `, last run ${formatDate(behavioral.evalsLastRun)}`
    : "";
  return (
    <Text>
      Agent evals: {formatRatio(behavioral.evalPassRate)} pass{average && ` (${average})`}
      {lastRun}
    </Text>
  );
}

export function AcmmPage() {
  const [report, setReport] = useState<AcmmReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch("/acmm-report.json", { signal: controller.signal });
        if (!response.ok) {
          throw new Error(`Failed to load report: ${response.status}`);
        }
        const data: AcmmReport = await response.json();
        if (!controller.signal.aborted) setReport(data);
      } catch (err) {
        if (!controller.signal.aborted) {
          setError(err instanceof Error ? err.message : "Unknown error");
        }
      }
    }
    void load();
    return () => {
      controller.abort();
    };
  }, []);

  if (error) {
    return (
      <div className={styles.container}>
        <Heading level={1}>ACMM Dashboard</Heading>
        <Text role="alert" className={styles.error}>
          Error loading report: {error}
        </Text>
      </div>
    );
  }

  if (!report) {
    return (
      <div className={styles.container}>
        <Heading level={1}>ACMM Dashboard</Heading>
        <div className={styles.loading}>
          <Spinner size="md" />
        </div>
      </div>
    );
  }

  const { repo } = report;
  const labels = criterionLabels(Object.keys(repo.checks));
  const passCount = Object.values(repo.checks).filter((c) => c.passed).length;
  const failCount = Object.values(repo.checks).filter((c) => !c.passed).length;

  return (
    <div className={styles.container}>
      <header className={styles.header}>
        <Heading level={1}>ACMM Dashboard</Heading>
        <Text className={styles.subtitle}>AI Codebase Maturity Model — repo-level audit</Text>
        <DashboardPurpose current="/acmm" />
        <Text className={styles.meta}>
          Audited {repo.lastRun ? formatDate(repo.lastRun) : "date unknown"}
          {" · "}
          <a href="/acmm-report.json" className={styles.jsonLink}>
            View raw JSON
          </a>
        </Text>
      </header>

      <Card className={styles.wsCard}>
        <div className={styles.wsHeader}>
          <div className={styles.levelDisplay}>
            <Text className={styles.levelNumber}>L{repo.currentLevel}</Text>
            <div className={styles.levelInfo}>
              <Text className={styles.wsName}>{repo.levelName}</Text>
              {repo.role && <Text className={styles.wsLevel}>{repo.role}</Text>}
            </div>
          </div>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setExpanded((prev) => !prev)}
            aria-expanded={expanded}
            aria-label={expanded ? "Hide criteria" : "Show criteria"}
          >
            <Text as="span" aria-hidden="true" className={styles.toggleGlyph}>
              {expanded ? "▲" : "▼"}
            </Text>
          </Button>
        </div>
        <div className={styles.wsCoverage}>
          <div className={styles.coverageLabel}>
            <Text>
              {repo.summary.detected}/{repo.summary.total} criteria
            </Text>
            <Text>{formatRatio(repo.summary.coverage)}</Text>
          </div>
          <div className={styles.progressTrack}>
            <div
              className={styles.progressFill}
              style={{ width: `${clampPercent(repo.summary.coverage * 100)}%` }}
            />
          </div>
        </div>
        <div className={styles.detailSection}>
          <EvalsSummary behavioral={repo.behavioral} />
        </div>

        {expanded && (
          <div className={styles.wsDetails}>
            {repo.behavioralGates.length > 0 && (
              <div className={styles.detailSection}>
                <Text className={styles.detailLabel}>Behavioral Gates</Text>
                <div className={styles.gateList}>
                  {repo.behavioralGates.map((gate) => (
                    <div key={gate.name} className={styles.gateRow}>
                      <Badge
                        variant={gate.unverifiable ? "neutral" : gate.passed ? "success" : "error"}
                        size="sm"
                      >
                        {gate.unverifiable ? "Unverifiable" : gate.passed ? "Pass" : "Fail"}
                      </Badge>
                      <Text className={styles.gateRowName}>{gate.name.replace(/-/g, " ")}</Text>
                      <Text className={styles.gateRowValue}>
                        {gate.value === null ? "—" : formatGateNumber(gate.value)} /{" "}
                        {formatGateNumber(gate.threshold)}
                      </Text>
                    </div>
                  ))}
                </div>
              </div>
            )}
            <div className={styles.detailSection}>
              <Text className={styles.detailLabel}>
                Criteria — {passCount} pass / {failCount} fail
              </Text>
              <div className={styles.criteriaList}>
                {Object.entries(repo.checks).map(([id, check]) => (
                  <div key={id} className={styles.criteriaRow}>
                    <Text className={check.passed ? styles.passIcon : styles.failIcon}>
                      {check.passed ? "✓" : "✗"}
                    </Text>
                    <Text className={styles.criteriaId}>{labels.get(id) ?? id}</Text>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </Card>
    </div>
  );
}
