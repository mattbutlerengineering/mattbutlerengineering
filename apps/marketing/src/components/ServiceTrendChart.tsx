import { Text } from "@mattbutlerengineering/rialto";
import {
  describeServiceSeries,
  type TrendPoint,
  type TrendSeries,
} from "../data/ai-health-trends.js";
import styles from "./ServiceTrendChart.module.css";

/**
 * Several services measured by the same weekly runs, one line each (#15573).
 * `TrendChart` draws a single daily series, where a day without a reading is
 * a gap. Here the days between two runs are not, so a line joins neighbouring
 * runs and breaks where one has no score for the service or never happened.
 *
 * As there, the drawing is hidden from assistive tech, the text and the table
 * say everything it shows, and no meaning rests on colour: each line has its
 * own dash and mark, repeated beside its sentence.
 */
export interface ServiceTrendChartProps {
  readonly series: readonly TrendSeries[];
  readonly min: number;
  readonly max: number;
  readonly formatValue: (value: number) => string;
  /** Names the figure and its table. */
  readonly caption: string;
  readonly testId: string;
}

const VIEW_WIDTH = 600;
const VIEW_HEIGHT = 180;
const PAD_X = 8;
const PAD_Y = 12;
const DOT_RADIUS = 3;
const DASHES = ["none", "8 6", "2 5", "12 5 2 5"];
/** Runs are weekly, a day or so late at times. Further apart, one was missed. */
const MAX_DAYS_BETWEEN_RUNS = 10;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(to) - Date.parse(from)) / MS_PER_DAY);

type Score = TrendPoint & { readonly value: number };
const isScore = (point: TrendPoint): point is Score => point.value !== null;

/** Neighbouring runs that both have a score; a lone one is left to its dot. */
function splitIntoRuns(points: readonly TrendPoint[]): Score[][] {
  const runs: Score[][] = [[]];
  for (const point of points) {
    const run = runs[runs.length - 1] ?? [];
    const previous = run[run.length - 1];
    if (!isScore(point)) {
      runs.push([]);
    } else if (previous && daysBetween(previous.date, point.date) > MAX_DAYS_BETWEEN_RUNS) {
      runs.push([point]);
    } else {
      run.push(point);
    }
  }
  return runs.filter((run) => run.length > 1);
}

const dashOf = (index: number) => DASHES[index % DASHES.length];

/** Circle, square, hollow circle, hollow square, in the order of the dashes. */
function Mark({
  index,
  cx,
  cy,
  testId = "service-dot",
}: {
  readonly index: number;
  readonly cx: number;
  readonly cy: number;
  readonly testId?: string;
}) {
  const className = index % DASHES.length < 2 ? styles.dot : styles.hollowDot;
  return index % 2 === 0 ? (
    <circle className={className} data-testid={testId} cx={cx} cy={cy} r={DOT_RADIUS} />
  ) : (
    <rect
      className={className}
      data-testid={testId}
      x={cx - DOT_RADIUS}
      y={cy - DOT_RADIUS}
      width={DOT_RADIUS * 2}
      height={DOT_RADIUS * 2}
    />
  );
}

export function ServiceTrendChart({
  series,
  min,
  max,
  formatValue,
  caption,
  testId,
}: ServiceTrendChartProps) {
  const dates = [...new Set(series.flatMap(({ points }) => points.map((p) => p.date)))].sort();
  const firstDate = dates[0];
  const lastDate = dates[dates.length - 1];

  if (firstDate === undefined || lastDate === undefined) {
    return (
      <figure className={styles.figure} data-testid={testId}>
        <Text>{caption}: no history yet.</Text>
      </figure>
    );
  }

  const span = daysBetween(firstDate, lastDate);
  const x = (date: string) =>
    PAD_X + (span > 0 ? daysBetween(firstDate, date) / span : 0.5) * (VIEW_WIDTH - PAD_X * 2);
  const y = (value: number) =>
    PAD_Y + (1 - (value - min) / (max - min)) * (VIEW_HEIGHT - PAD_Y * 2);

  return (
    <figure className={styles.figure} data-testid={testId}>
      <svg
        className={styles.chart}
        viewBox={`0 0 ${VIEW_WIDTH} ${VIEW_HEIGHT}`}
        aria-hidden="true"
        focusable="false"
      >
        {[min, (min + max) / 2, max].map((value) => (
          <line
            key={value}
            className={styles.gridline}
            x1={PAD_X}
            x2={VIEW_WIDTH - PAD_X}
            y1={y(value)}
            y2={y(value)}
          />
        ))}
        {series.map(({ label, points }, index) => (
          <g key={label}>
            {splitIntoRuns(points).map((run) => (
              <polyline
                key={run[0]?.date}
                className={styles.line}
                data-testid="service-line"
                strokeDasharray={dashOf(index)}
                points={run.map((p) => `${x(p.date)},${y(p.value)}`).join(" ")}
              />
            ))}
            {points.filter(isScore).map((p) => (
              <Mark key={p.date} index={index} cx={x(p.date)} cy={y(p.value)} />
            ))}
          </g>
        ))}
      </svg>
      <div className={styles.axis}>
        <Text as="span">{firstDate}</Text>
        <Text as="span">
          scale {formatValue(min)}–{formatValue(max)}
        </Text>
        <Text as="span">{lastDate}</Text>
      </div>
      <ul className={styles.services}>
        {series.map((service, index) => (
          <li key={service.label} className={styles.service}>
            <svg className={styles.swatch} viewBox="0 0 32 8" aria-hidden="true" focusable="false">
              <line
                className={styles.line}
                strokeDasharray={dashOf(index)}
                x1={1}
                x2={31}
                y1={4}
                y2={4}
              />
              <Mark index={index} cx={16} cy={4} testId="service-key" />
            </svg>
            <Text as="span">{describeServiceSeries(service, formatValue)}</Text>
          </li>
        ))}
      </ul>
      <div className={styles.srOnly}>
        {/* A plain table for the same reason as in TrendChart: Rialto's has
            focusable controls, wrong inside a visually-hidden element. */}
        {/* eslint-disable mbe-local/prefer-rialto-components */}
        <table>
          <caption>{caption}</caption>
          <thead>
            <tr>
              <th scope="col">Date</th>
              {series.map(({ label }) => (
                <th key={label} scope="col">
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {dates.map((date) => (
              <tr key={date}>
                <td>{date}</td>
                {series.map(({ label, points }) => {
                  const value = points.find((p) => p.date === date)?.value ?? null;
                  return <td key={label}>{value === null ? "No score" : formatValue(value)}</td>;
                })}
              </tr>
            ))}
          </tbody>
        </table>
        {/* eslint-enable mbe-local/prefer-rialto-components */}
      </div>
    </figure>
  );
}
