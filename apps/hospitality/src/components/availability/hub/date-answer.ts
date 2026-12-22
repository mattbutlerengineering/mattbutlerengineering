import {
  resolveDayV2,
  type LayerV2,
  type ResolvedClosure,
  type ResolvedDaySummaryV2,
  type ResolvedDayV2,
} from "@mbe/availability";
import type { AvailabilityConfigV2 } from "@mbe/types";

export type DateAnswerRule =
  | {
      readonly kind: "regular" | "seasonal";
      readonly scheduleId: string;
      readonly name: string;
    }
  | {
      readonly kind: "useHours" | "special" | "closure" | "tonight";
      readonly ruleId: string;
    };

export type DateAnswerHubRow = 1 | 2 | 3 | 4;

export interface DateAnswerBand {
  readonly from: number;
  readonly to: number;
}

export interface DateAnswer {
  readonly date: string;
  readonly services: readonly {
    readonly name: string;
    readonly opensAt: number;
    readonly closesAt: number;
    readonly closed?: readonly DateAnswerBand[];
  }[];
  readonly closedBand: DateAnswerBand | null;
  readonly otherClosedBands?: readonly DateAnswerBand[];
  readonly deciding: DateAnswerRule | null;
  readonly beneath: DateAnswerRule | null;
  readonly hubRow: DateAnswerHubRow | null;
}

const HUB_ROW: Record<DateAnswerRule["kind"], DateAnswerHubRow> = {
  regular: 1,
  seasonal: 2,
  useHours: 3,
  special: 3,
  closure: 4,
  tonight: 4,
};

const CIVIL_DATE = /^\d{4}-\d{2}-\d{2}$/;

function isRealDate(value: string): boolean {
  if (!CIVIL_DATE.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function ruleOf(config: AvailabilityConfigV2, layer: LayerV2): DateAnswerRule | null {
  if (layer.kind === "weekly_schedule") {
    const sched = config.weeklySchedules.find((s) => s.id === layer.id);
    return {
      kind: sched?.isDefault ? "regular" : "seasonal",
      scheduleId: layer.id,
      name: sched?.name ?? layer.label,
    };
  }
  if (layer.kind === "date_exception") {
    const ex = config.dateExceptions.find((e) => e.id === layer.id);
    if (ex?.source === "tonight") return { kind: "tonight", ruleId: layer.id };
    if (ex?.kind === "closed") return { kind: "closure", ruleId: layer.id };
    if (ex?.kind === "use_schedule") return { kind: "useHours", ruleId: layer.id };
    return { kind: "special", ruleId: layer.id };
  }
  const blk = config.availabilityBlocks.find((b) => b.id === layer.id);
  return { kind: blk?.source === "tonight" ? "tonight" : "closure", ruleId: layer.id };
}

function venueBandsOf(day: ResolvedDaySummaryV2): ResolvedClosure[] {
  return day.closures.filter((c) => c.targetKind === "venue");
}

interface Span {
  readonly from: number;
  readonly to: number;
}

function mergedSpans(spans: readonly Span[]): Span[] {
  return spans
    .map(({ from, to }) => ({ from, to }))
    .sort((a, b) => a.from - b.from)
    .reduce<Span[]>((merged, span) => {
      const last = merged.at(-1);
      return last && span.from <= last.to
        ? [...merged.slice(0, -1), { from: last.from, to: Math.max(last.to, span.to) }]
        : [...merged, span];
    }, []);
}

function closedSpansOf(day: ResolvedDaySummaryV2): Span[] {
  return mergedSpans(venueBandsOf(day));
}

function openSpans(open: Span, closed: readonly Span[]): Span[] {
  return closed.reduce<Span[]>(
    (left, band) =>
      left.flatMap((span) =>
        [
          { from: span.from, to: Math.min(span.to, band.from) },
          { from: Math.max(span.from, band.to), to: span.to },
        ].filter((piece) => piece.from < piece.to)
      ),
    open.from < open.to ? [open] : []
  );
}

interface ServiceReport {
  readonly name: string;
  readonly opensAt: number;
  readonly closesAt: number;
  readonly open: readonly Span[];
  readonly closed: readonly Span[];
}

function serviceReports(day: ResolvedDaySummaryV2): ServiceReport[] {
  const venue = closedSpansOf(day);
  return day.services.map((service) => {
    const { name, opensAt, closesAt } = service;
    const own = mergedSpans(
      day.closures.filter(
        (c) => c.targetKind === "service" && c.venueServiceId === service.venueServiceId
      )
    );
    return {
      name,
      opensAt,
      closesAt,
      open: openSpans({ from: opensAt, to: closesAt }, mergedSpans([...venue, ...own])),
      closed: own.flatMap((band) =>
        openSpans({ from: Math.max(band.from, opensAt), to: Math.min(band.to, closesAt) }, venue)
      ),
    };
  });
}

function servicesOf(day: ResolvedDaySummaryV2): DateAnswer["services"] {
  return serviceReports(day)
    .filter((s) => s.closed.length === 0 || s.open.length > 0)
    .map(({ name, opensAt, closesAt, closed }) => ({
      name,
      opensAt,
      closesAt,
      ...(closed.length > 0 ? { closed } : {}),
    }));
}

function closedBandsOf(day: ResolvedDayV2, top: LayerV2 | undefined): Span[] {
  const spans = closedSpansOf(day);
  const own = venueBandsOf(day).find((c) => c.ruleId === top?.id);
  const first = (own && spans.find((s) => s.from <= own.from && own.to <= s.to)) ?? spans[0];
  return first ? [first, ...spans.filter((s) => s !== first)] : [];
}

/** What happens on `date` and which rule decided it; `null` for a date that is not a real one. */
export function dateAnswer(
  config: AvailabilityConfigV2,
  timezone: string,
  date: string
): DateAnswer | null {
  if (!isRealDate(date)) return null;
  const day = resolveDayV2({ timezone, config }, date);
  const layers = [...day.explanation].reverse();
  const top = layers[0];
  const lower = layers[1];
  const deciding = top ? ruleOf(config, top) : null;
  const beneath = lower ? ruleOf(config, lower) : null;
  const [closedBand, ...otherClosedBands] = closedBandsOf(day, top);
  return {
    date,
    services: servicesOf(day),
    closedBand: closedBand ?? null,
    ...(otherClosedBands.length > 0 ? { otherClosedBands } : {}),
    deciding,
    beneath,
    hubRow: deciding ? HUB_ROW[deciding.kind] : null,
  };
}
