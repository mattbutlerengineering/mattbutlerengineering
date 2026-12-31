import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import type { ParseKeys } from "i18next";
import { Button, Text } from "@mattbutlerengineering/rialto";
import { TERM_POSITIONS, TERM_RELATIONS } from "../../i18n/terminology.js";
import { TERM_SCENARIOS } from "../../i18n/terminology-scenarios.js";
import {
  CHIP_INSET,
  CHIP_SIZE,
  NODE_HEIGHT,
  chipLabelCenterX,
  NODE_WIDTH,
  diagramSize,
  edgeBetween,
  labelLines,
  nodeCenter,
} from "./diagram-geometry.js";
import { IdentityGroup } from "../../resource-identity/IdentityGroup.js";
import { ResourceChip } from "../../resource-identity/ResourceChip.js";
import { identityForTerm } from "../../resource-identity/registry.js";
import nodeIdentity from "../../resource-identity/identity-node.module.css";
import styles from "./TerminologyDiagram.module.css";

const LINE_HEIGHT = 14;

const NODE_IDS = [...new Set(TERM_RELATIONS.flatMap(({ from, to }) => [from, to]))];
const SIZE = diagramSize(NODE_IDS.map((id) => TERM_POSITIONS[id]!));

function useTerm() {
  const { t } = useTranslation();
  return (id: string) => t(`terminology.terms.${id}` as ParseKeys);
}

type State = "normal" | "active" | "dimmed";

/** The edges and terms a view lights up; everything else dims. `null` lights nothing: show all. */
function highlight(
  scenarioId: string | null,
  step: number | null,
  focusTerm: string | null
): { readonly edges: ReadonlySet<number>; readonly nodes: ReadonlySet<string> } | null {
  const lit = (edgeIndexes: number[]) => ({
    edges: new Set(edgeIndexes),
    nodes: new Set(edgeIndexes.flatMap((i) => [TERM_RELATIONS[i]!.from, TERM_RELATIONS[i]!.to])),
  });
  const scenario = TERM_SCENARIOS.find(({ id }) => id === scenarioId);
  if (scenario) {
    const steps = step === null ? scenario.steps : [scenario.steps[step]!];
    return lit(steps.map((s) => relationIndex(s)));
  }
  if (focusTerm) {
    const indexes = TERM_RELATIONS.flatMap((r, i) =>
      r.from === focusTerm || r.to === focusTerm ? [i] : []
    );
    const view = lit(indexes);
    return { edges: view.edges, nodes: new Set([...view.nodes, focusTerm]) };
  }
  return null;
}

function relationIndex(step: { from: string; label: string; to: string }): number {
  return TERM_RELATIONS.findIndex(
    (r) => r.from === step.from && r.label === step.label && r.to === step.to
  );
}

/**
 * How the terms relate, drawn as boxes and arrows, with the same relationships as a list for
 * screen readers (and anyone who prefers words). The SVG scrolls sideways below its natural
 * width instead of shrinking its labels.
 */
export function TerminologyDiagram() {
  const { t } = useTranslation();
  const term = useTerm();
  const listId = useId();
  const titleId = useId();
  const arrowId = useId();
  const [scenarioId, setScenarioId] = useState<string | null>(null);
  const [step, setStep] = useState<number | null>(null);
  const [pinned, setPinned] = useState<string | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);

  const scenario = TERM_SCENARIOS.find(({ id }) => id === scenarioId) ?? null;
  const focusTerm = hovered ?? pinned;
  const lit = highlight(scenarioId, step, focusTerm);
  const edgeState = (i: number): State =>
    !lit ? "normal" : lit.edges.has(i) ? "active" : "dimmed";
  const nodeState = (id: string): State =>
    !lit ? "normal" : lit.nodes.has(id) ? "active" : "dimmed";

  const pickScenario = (id: string) => {
    setScenarioId(scenarioId === id ? null : id);
    setStep(null);
  };
  const stepNumbers = new Map(
    (scenario?.steps ?? []).map((s, i) => [relationIndex(s), i + 1] as const)
  );
  const panelTerm = hovered ?? pinned;

  const sentence = (relation: (typeof TERM_RELATIONS)[number]) =>
    t(relation.optional ? "terminology.diagram.relationOptional" : "terminology.diagram.relation", {
      from: term(relation.from),
      label: t(`terminology.relations.${relation.label}` as ParseKeys),
      to: term(relation.to),
    });

  return (
    <div className={styles.diagram}>
      <Text variant="body" color="primary" className={styles.lead}>
        {t("terminology.diagram.lead")}
      </Text>
      <div
        className={styles.picker}
        role="group"
        aria-label={t("terminology.diagram.scenariosLabel")}
      >
        {TERM_SCENARIOS.map(({ id }) => (
          <Button
            key={id}
            size="sm"
            variant={scenarioId === id ? "primary" : "secondary"}
            aria-pressed={scenarioId === id}
            onClick={() => pickScenario(id)}
          >
            {t(`terminology.diagram.scenarios.${id}.title` as ParseKeys)}
          </Button>
        ))}
      </div>
      <div className={styles.stage}>
        <div
          className={styles.scroller}
          role="group"
          aria-label={t("terminology.diagram.title")}
          // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- the diagram scrolls sideways on narrow screens, so it must be keyboard reachable (axe: scrollable-region-focusable)
          tabIndex={0}
        >
          <svg
            className={styles.svg}
            viewBox={`0 0 ${SIZE.width} ${SIZE.height}`}
            width={SIZE.width}
            height={SIZE.height}
            role="img"
            aria-labelledby={titleId}
            aria-describedby={listId}
          >
            <title id={titleId}>{t("terminology.diagram.label")}</title>
            <defs>
              <marker
                id={arrowId}
                viewBox="0 0 10 10"
                refX="9"
                refY="5"
                markerWidth="7"
                markerHeight="7"
                orient="auto-start-reverse"
              >
                <path d="M 0 0 L 10 5 L 0 10 z" className={styles.arrowHead} />
              </marker>
            </defs>
            {TERM_RELATIONS.map((relation, index) => {
              const { start, end } = edgeBetween(
                TERM_POSITIONS[relation.from]!,
                TERM_POSITIONS[relation.to]!
              );
              const state = edgeState(index);
              const number = stepNumbers.get(index);
              return (
                <g
                  key={`${relation.from}-${relation.label}-${relation.to}`}
                  data-testid="diagram-edge"
                  data-state={state}
                  className={styles[state]}
                >
                  <line
                    x1={start.x}
                    y1={start.y}
                    x2={end.x}
                    y2={end.y}
                    className={relation.optional ? styles.edgeOptional : styles.edge}
                    markerEnd={`url(#${arrowId})`}
                  />
                  {number !== undefined && state === "active" ? (
                    <g transform={`translate(${(start.x + end.x) / 2} ${(start.y + end.y) / 2})`}>
                      <circle r={9} className={styles.stepBadge} />
                      <text
                        data-testid="diagram-step-number"
                        textAnchor="middle"
                        dominantBaseline="central"
                        className={styles.stepNumber}
                      >
                        {number}
                      </text>
                    </g>
                  ) : null}
                </g>
              );
            })}
            {NODE_IDS.map((id) => {
              const center = nodeCenter(TERM_POSITIONS[id]!);
              const labelX = identityForTerm(id) ? chipLabelCenterX(center.x) : center.x;
              const lines = labelLines(term(id));
              const firstBaseline = center.y - ((lines.length - 1) * LINE_HEIGHT) / 2;
              return (
                <IdentityGroup
                  key={id}
                  resource={id}
                  testId="diagram-node"
                  groupProps={{
                    "data-state": nodeState(id),
                    className: styles[nodeState(id)],
                    onMouseEnter: () => setHovered(id),
                    onMouseLeave: () => setHovered(null),
                    onClick: () => setPinned(pinned === id ? null : id),
                  }}
                >
                  <rect
                    x={center.x - NODE_WIDTH / 2}
                    y={center.y - NODE_HEIGHT / 2}
                    width={NODE_WIDTH}
                    height={NODE_HEIGHT}
                    rx={6}
                    className={`${styles.node} ${nodeIdentity.node}`}
                  />
                  {identityForTerm(id) ? (
                    <g
                      transform={`translate(${center.x - NODE_WIDTH / 2 + CHIP_INSET} ${center.y - CHIP_SIZE / 2})`}
                    >
                      <ResourceChip resource={id} size={CHIP_SIZE} />
                    </g>
                  ) : null}
                  <text
                    x={labelX}
                    y={firstBaseline}
                    textAnchor="middle"
                    dominantBaseline="central"
                    className={styles.label}
                  >
                    {lines.map((line, index) => (
                      <tspan key={line} x={labelX} dy={index === 0 ? 0 : LINE_HEIGHT}>
                        {line}
                      </tspan>
                    ))}
                  </text>
                </IdentityGroup>
              );
            })}
          </svg>
        </div>
        <div className={styles.aside}>
          {scenario ? (
            <div className={styles.walk}>
              <div className={styles.walkButtons}>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={step === null}
                  onClick={() => setStep(step === null || step === 0 ? null : step - 1)}
                >
                  {t("terminology.diagram.back")}
                </Button>
                <Button
                  size="sm"
                  variant="primary"
                  disabled={step !== null && step >= scenario.steps.length - 1}
                  onClick={() => setStep(step === null ? 0 : step + 1)}
                >
                  {t("terminology.diagram.next")}
                </Button>
              </div>
              <Text
                variant="body"
                color="primary"
                className={styles.prose}
                data-testid="diagram-caption"
                aria-live="polite"
              >
                <>
                  {step === null
                    ? t(`terminology.diagram.scenarios.${scenario.id}.title` as ParseKeys)
                    : `${t("terminology.diagram.stepOf", {
                        current: step + 1,
                        total: scenario.steps.length,
                      })}: ${t(`terminology.diagram.scenarios.${scenario.id}.step${step + 1}` as ParseKeys)}`}
                </>
              </Text>
            </div>
          ) : null}
          <div
            className={styles.picker}
            role="group"
            aria-label={t("terminology.diagram.termsLabel")}
          >
            {NODE_IDS.map((id) => (
              <Button
                key={id}
                size="sm"
                variant={pinned === id ? "primary" : "ghost"}
                aria-pressed={pinned === id}
                onClick={() => setPinned(pinned === id ? null : id)}
              >
                {term(id)}
              </Button>
            ))}
          </div>
          <div data-testid="diagram-panel" className={styles.panel}>
            {panelTerm ? (
              <>
                <Text as="h4" variant="label" color="primary">
                  {term(panelTerm)}
                </Text>
                <Text variant="body" color="primary" className={styles.prose}>
                  {t(`terminology.definitions.${panelTerm}` as ParseKeys)}
                </Text>
              </>
            ) : (
              <Text variant="body" color="secondary" className={styles.prose}>
                {t("terminology.diagram.panelHint")}
              </Text>
            )}
          </div>
        </div>
      </div>
      <Text as="h4" variant="label" color="primary">
        {t("terminology.diagram.listLabel")}
      </Text>
      <ul id={listId} className={styles.list}>
        {TERM_RELATIONS.map((relation) => (
          <li key={`${relation.from}-${relation.label}-${relation.to}`}>
            <Text variant="body" color="primary" className={styles.prose}>
              {sentence(relation)}
            </Text>
          </li>
        ))}
      </ul>
    </div>
  );
}

TerminologyDiagram.displayName = "TerminologyDiagram";
