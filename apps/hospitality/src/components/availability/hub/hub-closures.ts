import { addDays, blockCoversDate, resolveDaySummaryV2 } from "@mbe/availability";
import type { AvailabilityBlock, AvailabilityConfigV2 } from "@mbe/types";
import { isPauseInForce } from "../close-draft.js";
import { nextDateOn } from "./rule-dates.js";

/** Hub row 4, closures and pauses, as facts with no text (see `hub-rows.ts`). */

type BookingChannel = Extract<AvailabilityBlock, { targetKind: "channel" }>["channels"][number];

export type HubClosureTarget =
  | { readonly kind: "venue" }
  | { readonly kind: "service"; readonly venueServiceId: string; readonly name: string | null }
  | { readonly kind: "section"; readonly sectionId: string; readonly name: string | null }
  | { readonly kind: "tables"; readonly count: number }
  | { readonly kind: "booking"; readonly channels: readonly BookingChannel[] };

export interface HubClosure {
  readonly ruleId: string;
  readonly target: HubClosureTarget;
  readonly nextOn: string;
  readonly startsOn: string;
  readonly endsOn: string | null;
  readonly weekdays: readonly number[] | null;
  readonly window: { readonly from: number; readonly to: number } | null;
}

export interface HubOnlinePause {
  readonly ruleId: string;
  readonly source: "closure" | "tonight";
  readonly inForce: boolean;
  readonly fromMinute: number | null;
  readonly untilMinute: number | null;
  readonly endsOn: string | null;
}

export interface HubTonightChange {
  readonly ruleId: string;
  readonly closeAt: number | null;
  readonly window: { readonly from: number; readonly to: number } | null;
}

export interface ClosuresRow {
  readonly row: 4;
  readonly pause: HubOnlinePause | null;
  readonly tonight: readonly HubTonightChange[];
  readonly now: readonly HubClosure[];
  readonly next: HubClosure | null;
}

export interface ClosuresRowInput {
  readonly config: AvailabilityConfigV2;
  readonly sectionNames: ReadonlyMap<string, string>;
  readonly timezone: string;
  readonly today: string;
  readonly nowMinute: number;
}

const MINUTES_PER_DAY = 1440;
const END_OF_SERVICE_DAY = 2880;

export interface Clock extends ClosuresRowInput {
  readonly blocks: readonly AvailabilityBlock[];
  readonly yesterday: string;
  readonly lateMinute: number | null;
}

function clockOf(input: ClosuresRowInput): Clock {
  const { config, timezone, today, nowMinute } = input;
  const yesterday = addDays(today, -1);
  const lastClose = Math.max(
    0,
    ...resolveDaySummaryV2({ timezone, config }, yesterday).services.map((s) => s.closesAt)
  );
  const late = nowMinute + MINUTES_PER_DAY;
  return {
    ...input,
    blocks: config.availabilityBlocks.filter((b) => !b.deletedAt),
    yesterday,
    lateMinute: late < lastClose ? late : null,
  };
}

function isOnlinePause(block: AvailabilityBlock): boolean {
  return (
    !block.deletedAt &&
    block.source !== "tonight" &&
    block.targetKind === "channel" &&
    block.channels.length === 1 &&
    block.channels[0] === "online" &&
    (block.repeatWeekdays?.length ?? 0) === 0
  );
}

const endMinute = (to: number | undefined): number | null =>
  to !== undefined && to < END_OF_SERVICE_DAY ? to : null;

const soonestFirst = (a: HubOnlinePause, b: HubOnlinePause) =>
  (a.fromMinute ?? 0) - (b.fromMinute ?? 0);

function blockPauses(clock: Clock): HubOnlinePause[] {
  const { config, blocks, timezone, today, yesterday, nowMinute, lateMinute } = clock;
  const pauses = blocks.filter(isOnlinePause);
  // A pause for last night alone still holds while that night runs past midnight (#14394).
  const lastNight = pauses.flatMap((b): HubOnlinePause[] => {
    if (lateMinute === null || blockCoversDate(b, today) || !blockCoversDate(b, yesterday)) {
      return [];
    }
    if (b.window != null && b.window.to <= lateMinute) return [];
    return [
      {
        ruleId: b.id,
        source: "closure",
        inForce: (b.window?.from ?? 0) <= lateMinute,
        fromMinute: b.window?.from ?? null,
        untilMinute: endMinute(b.window?.to),
        endsOn: today,
      },
    ];
  });
  const current = pauses
    .filter((b) => blockCoversDate(b, today))
    .filter((b) => b.window == null || nowMinute < b.window.to)
    .map((b): HubOnlinePause => ({
      ruleId: b.id,
      source: "closure",
      inForce: isPauseInForce(b, config, timezone, today, nowMinute),
      fromMinute: b.window?.from ?? null,
      untilMinute: endMinute(b.window?.to),
      endsOn: b.endsOn ?? null,
    }))
    .sort(soonestFirst);
  return [...current, ...lastNight];
}

function tonightMinute(block: AvailabilityBlock, clock: Clock): number | null {
  if (block.startsOn === clock.today) return clock.nowMinute;
  return block.startsOn === clock.yesterday ? clock.lateMinute : null;
}

function tonightPauses(clock: Clock): HubOnlinePause[] {
  const { blocks, today } = clock;
  return blocks
    .flatMap((block) => {
      const minute = block.source === "tonight" ? tonightMinute(block, clock) : null;
      if (block.source !== "tonight" || minute === null) return [];
      if (block.targetKind !== "channel" || !block.channels.includes("online")) return [];
      const from = block.window?.from ?? 0;
      const to = block.window?.to ?? END_OF_SERVICE_DAY;
      if (to <= minute) return [];
      const pause: HubOnlinePause = {
        ruleId: block.id,
        source: "tonight",
        inForce: from <= minute,
        fromMinute: from,
        untilMinute: endMinute(to),
        endsOn: today,
      };
      return [{ pause, lastNight: block.startsOn !== today }];
    })
    .sort((a, b) => Number(a.lastNight) - Number(b.lastNight) || soonestFirst(a.pause, b.pause))
    .map(({ pause }) => pause);
}

function onlinePause(clock: Clock): HubOnlinePause | null {
  const pauses = [...blockPauses(clock), ...tonightPauses(clock)];
  return pauses.find((p) => p.inForce) ?? [...pauses].sort(soonestFirst)[0] ?? null;
}

function tonightChanges(clock: Clock): HubTonightChange[] {
  return clock.blocks.flatMap((block): HubTonightChange[] => {
    const minute = block.source === "tonight" ? tonightMinute(block, clock) : null;
    if (block.source !== "tonight" || minute === null) return [];
    if (block.targetKind === "channel" || block.targetKind === "table") return [];
    const lastNight = block.startsOn !== clock.today;
    const from = block.window?.from ?? 0;
    const to = block.window?.to ?? END_OF_SERVICE_DAY;
    if (lastNight && to <= minute) return [];
    if (to >= END_OF_SERVICE_DAY) {
      return [{ ruleId: block.id, closeAt: from, window: null }];
    }
    return [{ ruleId: block.id, closeAt: null, window: { from, to } }];
  });
}

function inForceOn(block: AvailabilityBlock, clock: Clock): string | null {
  const { today, yesterday, nowMinute, lateMinute } = clock;
  const from = block.window?.from ?? 0;
  const to = block.window?.to ?? END_OF_SERVICE_DAY;
  if (blockCoversDate(block, today) && from <= nowMinute && nowMinute < to) return today;
  const runsLate =
    lateMinute !== null &&
    blockCoversDate(block, yesterday) &&
    from <= lateMinute &&
    lateMinute < to;
  return runsLate ? yesterday : null;
}

function waitingOn(block: AvailabilityBlock, clock: Clock): string | null {
  const { today, nowMinute } = clock;
  const first = nextDateOn(block, today);
  const passedToday = first === today && block.window != null && block.window.to <= nowMinute;
  return passedToday ? nextDateOn(block, addDays(today, 1)) : first;
}

function targetOf(block: AvailabilityBlock, clock: Clock): HubClosureTarget {
  if (block.targetKind === "service") {
    const service = clock.config.venueServices.find((s) => s.id === block.venueServiceId);
    return {
      kind: "service",
      venueServiceId: block.venueServiceId,
      name: service?.name ?? null,
    };
  }
  if (block.targetKind === "channel") return { kind: "booking", channels: block.channels };
  if (block.targetKind === "section") {
    return {
      kind: "section",
      sectionId: block.sectionId,
      name: clock.sectionNames.get(block.sectionId) ?? null,
    };
  }
  if (block.targetKind === "table") {
    return { kind: "tables", count: block.tableIds.length };
  }
  return { kind: "venue" };
}

function closureOf(block: AvailabilityBlock, nextOn: string, clock: Clock): HubClosure {
  return {
    ruleId: block.id,
    target: targetOf(block, clock),
    nextOn,
    startsOn: block.startsOn,
    endsOn: block.endsOn ?? null,
    weekdays: block.repeatWeekdays?.length ? block.repeatWeekdays : null,
    window: block.window ? { from: block.window.from, to: block.window.to } : null,
  };
}

export function closuresRow(input: ClosuresRowInput): ClosuresRow {
  const clock = clockOf(input);
  const pause = onlinePause(clock);
  const closures = clock.blocks
    .filter((b) => b.source !== "tonight")
    .filter((b) => b.endsOn == null || b.endsOn >= clock.yesterday)
    .filter((b) => b.id !== pause?.ruleId)
    .map((block) => ({ block, inForce: inForceOn(block, clock) }));
  const waiting = closures
    .flatMap(({ block, inForce }) => {
      const on = inForce === null ? waitingOn(block, clock) : null;
      return on === null ? [] : [closureOf(block, on, clock)];
    })
    .sort(
      (a, b) => a.nextOn.localeCompare(b.nextOn) || (a.window?.from ?? 0) - (b.window?.from ?? 0)
    );
  return {
    row: 4,
    pause,
    tonight: tonightChanges(clock),
    now: closures.flatMap(({ block, inForce }) =>
      inForce === null ? [] : [closureOf(block, inForce, clock)]
    ),
    next: waiting[0] ?? null,
  };
}
