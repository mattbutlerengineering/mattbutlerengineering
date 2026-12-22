import { useTranslation } from "react-i18next";
import { Alert, Text } from "@mattbutlerengineering/rialto";
import { blockCoversDate } from "@mbe/availability";
import type { AvailabilityBlock, ClosedByRule, ClosureOverlap, VenueService } from "@mbe/types";
import { useVenueFormat } from "../../hooks/useVenueFormat.js";
import { closedDates } from "./close-draft.js";
import { overlapLines } from "./closure-overlap-text.js";

export interface AlreadyClosedNoticeProps {
  readonly blocks: readonly AvailabilityBlock[];
  /** The block(s) as the form stands, `null` while incomplete. */
  readonly draft: AvailabilityBlock | readonly AvailabilityBlock[] | null;
  readonly services: readonly VenueService[];
  readonly today: string;
}

const isWholeDay = (b: AvailabilityBlock): boolean =>
  b.window == null || (b.window.from === 0 && b.window.to === 2880);

function coversTarget(existing: AvailabilityBlock, draft: AvailabilityBlock): boolean {
  if (existing.targetKind !== draft.targetKind) return false;
  switch (existing.targetKind) {
    case "venue":
      return true;
    case "service":
      return draft.targetKind === "service" && existing.venueServiceId === draft.venueServiceId;
    case "section":
      return draft.targetKind === "section" && existing.sectionId === draft.sectionId;
    case "channel":
      return (
        draft.targetKind === "channel" && draft.channels.some((c) => existing.channels.includes(c))
      );
    case "table":
      return (
        draft.targetKind === "table" && draft.tableIds.some((id) => existing.tableIds.includes(id))
      );
  }
}

function toClosedByRule(existing: AvailabilityBlock, dates: readonly string[]): ClosedByRule {
  const base = {
    ruleId: existing.id,
    startsOn: existing.startsOn,
    endsOn: existing.endsOn ?? null,
    repeatWeekdays: [...(existing.repeatWeekdays ?? [])],
    window: existing.window ?? undefined,
    dates: [...dates],
  };
  if (existing.targetKind === "service") {
    return { ...base, targetKind: "service", venueServiceId: existing.venueServiceId };
  }
  if (existing.targetKind === "channel") {
    return { ...base, targetKind: "booking", bookingTypes: [...existing.channels] };
  }
  if (existing.targetKind === "section" || existing.targetKind === "table") {
    return { ...base, targetKind: "tables" };
  }
  return { ...base, targetKind: "venue" };
}

function findOverlap(
  blocks: readonly AvailabilityBlock[],
  drafts: readonly AvailabilityBlock[]
): ClosureOverlap | null {
  const draftDates = [...new Set(drafts.flatMap((d) => closedDates(d)))].sort();
  if (draftDates.length === 0) return null;
  const coveredSet = new Set<string>();
  const by: ClosedByRule[] = [];
  for (const existing of blocks) {
    if (existing.deletedAt || !isWholeDay(existing)) continue;
    const matched = draftDates.filter((date) => {
      if (!blockCoversDate(existing, date)) return false;
      return drafts.some(
        (d) => d.id !== existing.id && coversTarget(existing, d) && blockCoversDate(d, date)
      );
    });
    if (matched.length === 0) continue;
    matched.forEach((d) => coveredSet.add(d));
    by.push(toClosedByRule(existing, matched));
  }
  if (by.length === 0) return null;
  return { everyDate: coveredSet.size >= draftDates.length, by };
}

/**
 * Warns that some of a draft's dates are shut already by a matching whole-day block. Never blocks:
 * a second block can be meant to outlast the first, and only the Manager knows.
 */
export function AlreadyClosedNotice({ blocks, draft, services }: AlreadyClosedNoticeProps) {
  const { t } = useTranslation();
  const format = useVenueFormat();
  if (!draft) return null;
  const drafts = Array.isArray(draft)
    ? (draft as readonly AvailabilityBlock[])
    : [draft as AvailabilityBlock];
  const overlap = findOverlap(blocks, drafts);
  if (!overlap) return null;
  const lines = overlapLines(overlap, "already", services, t, format);
  return (
    <Alert
      variant="warning"
      title={t(
        overlap.everyDate
          ? "availability.closureOverlap.alreadyTitle"
          : "availability.closureOverlap.alreadySomeTitle"
      )}
    >
      {lines.map((line) => (
        <Text key={line}>{line}</Text>
      ))}
      <Text>{t("availability.closureOverlap.alreadyHint")}</Text>
    </Alert>
  );
}
