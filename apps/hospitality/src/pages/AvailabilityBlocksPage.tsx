import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Alert,
  Button,
  Checkbox,
  Drawer,
  EmptyState,
  Input,
  Select,
  Skeleton,
  SkeletonGroup,
  Stack,
  Tag,
  Text,
  useToast,
} from "@mattbutlerengineering/rialto";
import type {
  AvailabilityBlock,
  AvailabilityBlockTarget,
  ClosureAlongsideV2,
  ClosureDecision,
  ClosureImpact,
} from "@mbe/types";
import {
  useAvailabilityConfigV2,
  useCreateClosureV2,
  usePreviewClosureImpactV2,
  useReopenClosureV2,
  useSaveAvailabilityConfigV2,
} from "../hooks/useAvailabilityV2.js";
import { useClosureSummaries, useRetryClosureRefunds } from "../hooks/useClosures.js";
import { useVenueFloorPlanSections } from "../hooks/useFloorPlans.js";
import { useTables } from "../hooks/useTables.js";
import { useAvailabilityScope } from "../hooks/useAvailabilityScope.js";
import { useFocusAfter } from "../hooks/useFocusAfter.js";
import { useNow } from "../hooks/useNow.js";
import { useVenueFormat } from "../hooks/useVenueFormat.js";
import { minutesOfDayIn } from "../utils/service-day.js";
import { ErrorRetryBanner } from "../components/ErrorRetryBanner.js";
import { RefreshFailedBanner } from "../components/RefreshFailedBanner.js";
import { blocksPage } from "../lib/blocks-page.js";
import { PageBody } from "../components/PageBody.js";
import { PageHeader } from "../components/PageHeader.js";
import { CallListDialog } from "../components/availability/CallListDialog.js";
import { RuleList } from "../components/availability/RuleList.js";
import { CloseStepTwo } from "../components/availability/CloseStepTwo.js";
import { GivenBackChoice } from "../components/availability/GivenBackChoice.js";
import { ResumePauseDialog } from "../components/availability/hub/ResumePauseDialog.js";
import {
  decisionsReady,
  editAlongside,
  isUrgent,
  toDecisions,
  willHaveStepTwo,
  type ChoiceMap,
} from "../components/availability/close-draft.js";
import {
  blocksAffectingReservations,
  countSectionTables,
  findActiveOnlinePauseBlock,
  findConflictingBlock,
  hasBroaderClosure,
  toggleExcludedDate,
} from "../components/availability/v2/blocks-v2.js";
import { weekdaySummary } from "../components/availability/weekday-summary.js";
import { ruleDate, ruleDates } from "../components/availability/rule-subjects.js";
import { describeV2Refusal, parseV2Conflict } from "../components/availability/v2/conflict-v2.js";
import { editedSource } from "../components/availability/v2/edited-source.js";
import { WEEKDAY_ORDER } from "../components/availability/v2/schedule-v2.js";
import { useUnsavedChanges } from "../hooks/useUnsavedChanges.js";
import styles from "./AvailabilityV2Pages.module.css";

type Channel = "online" | "phone" | "waitlist";

interface BlockDraft {
  id: string;
  targetKind: AvailabilityBlockTarget;
  venueServiceId: string;
  channels: Channel[];
  sectionId: string;
  tableIds: string[];
  startsOn: string;
  endsOn: string;
  untilReopen: boolean;
  repeatWeekdays: number[];
  excludedDates: string[];
  allDay: boolean;
  fromTime: string;
  toTime: string;
  untilClose: boolean;
  guestMessage: string;
  staffNote: string;
  source: "manual" | "holiday" | "tonight" | "pause";
  original?: AvailabilityBlock;
}

/** The end of the service day, how a block that runs until close is stored. */
const END_OF_SERVICE_DAY = 2880;

/** Minutes of the service day; past 24:00 is the night after midnight. */
function parseTimeMinutes(value: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  const total = hours * 60 + minutes;
  if (minutes > 59 || total > END_OF_SERVICE_DAY) return null;
  return total;
}

function timeText(minute: number): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(Math.floor(minute / 60))}:${pad(minute % 60)}`;
}

function endMinuteOf(draft: BlockDraft): number | null {
  return draft.untilClose ? END_OF_SERVICE_DAY : parseTimeMinutes(draft.toTime);
}

function isBlockDraftValid(draft: BlockDraft): boolean {
  if (!draft.startsOn) return false;
  if (!draft.untilReopen && draft.endsOn && draft.endsOn < draft.startsOn) return false;
  if (!draft.allDay) {
    const from = parseTimeMinutes(draft.fromTime);
    const to = endMinuteOf(draft);
    if (from === null || to === null || from >= to) return false;
  }
  switch (draft.targetKind) {
    case "venue":
      return true;
    case "service":
      return draft.venueServiceId.length > 0;
    case "channel":
      return draft.channels.length > 0;
    case "section":
      return draft.sectionId.length > 0;
    case "table":
      return draft.tableIds.length > 0;
  }
}

function toBlock(draft: BlockDraft): AvailabilityBlock {
  const endsOn = draft.untilReopen ? null : draft.endsOn || draft.startsOn;
  const from = parseTimeMinutes(draft.fromTime) ?? 1020;
  const to = endMinuteOf(draft) ?? 1320;
  const base = {
    id: draft.id,
    startsOn: draft.startsOn,
    endsOn,
    repeatWeekdays: draft.repeatWeekdays,
    excludedDates: draft.excludedDates,
    window: draft.allDay ? null : { version: 1 as const, from, to },
    ...(draft.original
      ? editedSource(draft.original, {
          startsOn: draft.startsOn,
          endsOn,
          kindChanged: draft.original.targetKind !== draft.targetKind,
        })
      : { source: draft.source }),
    ...(draft.guestMessage.trim() ? { guestMessage: draft.guestMessage.trim() } : {}),
    ...(draft.staffNote.trim() ? { staffNote: draft.staffNote.trim() } : {}),
  };
  switch (draft.targetKind) {
    case "venue":
      return { ...base, targetKind: "venue" };
    case "service":
      return { ...base, targetKind: "service", venueServiceId: draft.venueServiceId };
    case "channel":
      return {
        ...base,
        targetKind: "channel",
        channels: draft.channels,
      };
    case "section":
      return { ...base, targetKind: "section", sectionId: draft.sectionId };
    case "table":
      return { ...base, targetKind: "table", tableIds: draft.tableIds };
  }
}

const replacingOriginal = (draft: BlockDraft) => draft.original && editAlongside(draft.original);

/**
 * ADR-041 Concept 3 (Blocks): venue, service, channel (Pause Online),
 * section (with live table count), and table blocks. Inline `excludedDates` skip/restore
 * on repeating blocks, ADR-044 `block_conflict` recovery, non-blocking broader-closure
 * warning, and shared Step 2 closure outcomes (`CloseStepTwo`).
 */
export function AvailabilityBlocksPage() {
  const { t } = useTranslation();
  const scope = useAvailabilityScope();
  const { toast } = useToast();
  const format = useVenueFormat();
  const now = useNow();
  const { focusAfter } = useFocusAfter();
  useEffect(() => focusAfter({ kind: "pageHeading" }), [focusAfter]);

  const configQuery = useAvailabilityConfigV2({ venueId: scope.venueId });
  const sectionsQuery = useVenueFloorPlanSections({ venueId: scope.venueId });
  const tablesQuery = useTables({ venueId: scope.venueId ?? undefined, activeOnly: true });
  const summaries = useClosureSummaries({ venueId: scope.venueId });
  const saveConfig = useSaveAvailabilityConfigV2();
  const previewImpact = usePreviewClosureImpactV2();
  const createClosure = useCreateClosureV2();
  const reopenClosure = useReopenClosureV2();
  // The version the last inline save left, which the reloaded config can lag behind.
  const [inlineSaved, setInlineSaved] = useState<{ venueId: string; version: number } | null>(null);
  const retryRefunds = useRetryClosureRefunds();

  const [draft, setDraft] = useState<BlockDraft | null>(null);
  const [conflictBlock, setConflictBlock] = useState<AvailabilityBlock | null>(null);
  const [impact, setImpact] = useState<ClosureImpact | null>(null);
  const [choices, setChoices] = useState<ChoiceMap>({});
  const [tellGivenBack, setTellGivenBack] = useState(false);
  const [reopening, setReopening] = useState<AvailabilityBlock | null>(null);
  const [skipDateInputs, setSkipDateInputs] = useState<Record<string, string>>({});
  const [callListRuleId, setCallListRuleId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [errorKind, setErrorKind] = useState<"conflict" | "refresh" | "save" | null>(null);
  const submitKeyRef = useRef<{ payload: string; key: string } | null>(null);

  const clearError = () => {
    setError(null);
    setErrorKind(null);
  };

  const v2 = configQuery.data ?? null;
  const sections = sectionsQuery.data ?? [];
  const tables = tablesQuery.data ?? [];
  const services = useMemo(
    () => (v2?.config.venueServices ?? []).filter((s) => !s.archivedAt),
    [v2]
  );
  const liveBlocks = useMemo(
    () =>
      (v2?.config.availabilityBlocks ?? [])
        .filter((b) => !b.deletedAt)
        .sort((a, b) => a.startsOn.localeCompare(b.startsOn)),
    [v2]
  );
  const activePause = findActiveOnlinePauseBlock(liveBlocks, scope.today);

  const openNew = (preset?: Partial<BlockDraft>) => {
    submitKeyRef.current = null;
    clearError();
    setConflictBlock(null);
    setImpact(null);
    setChoices({});
    setTellGivenBack(false);
    setDraft({
      id: crypto.randomUUID(),
      targetKind: "venue",
      venueServiceId: services[0]?.id ?? "",
      channels: ["online"],
      sectionId: sections[0]?.id ?? "",
      tableIds: [],
      startsOn: scope.today,
      endsOn: scope.today,
      untilReopen: false,
      repeatWeekdays: [],
      excludedDates: [],
      allDay: true,
      fromTime: "17:00",
      toTime: "21:00",
      untilClose: false,
      guestMessage: "",
      staffNote: "",
      source: "manual",
      ...preset,
    });
  };

  const openEdit = (block: AvailabilityBlock) => {
    submitKeyRef.current = null;
    clearError();
    setConflictBlock(null);
    setImpact(null);
    setChoices({});
    setTellGivenBack(false);
    const endsAtClose = block.window?.to === END_OF_SERVICE_DAY;
    setDraft({
      // An edit saves a new block and removes this one: the server never takes an id twice.
      id: crypto.randomUUID(),
      targetKind: block.targetKind,
      venueServiceId:
        block.targetKind === "service" ? block.venueServiceId : (services[0]?.id ?? ""),
      channels: block.targetKind === "channel" ? [...block.channels] : ["online"],
      sectionId: block.targetKind === "section" ? block.sectionId : (sections[0]?.id ?? ""),
      tableIds: block.targetKind === "table" ? [...block.tableIds] : [],
      startsOn: block.startsOn,
      endsOn: block.endsOn ?? block.startsOn,
      untilReopen: !block.endsOn,
      repeatWeekdays: [...(block.repeatWeekdays ?? [])],
      excludedDates: [...(block.excludedDates ?? [])],
      allDay: !block.window,
      fromTime: block.window ? timeText(block.window.from) : "17:00",
      toTime: !block.window ? "21:00" : endsAtClose ? "24:00" : timeText(block.window.to),
      untilClose: endsAtClose,
      guestMessage: block.guestMessage ?? "",
      staffNote: block.staffNote ?? "",
      source: block.source,
      original: block,
    });
  };

  // A form being saved cannot be cancelled any more (ADR-057 rule 4). Saving starts with the
  // preview, which goes straight on to the save when no booking is affected.
  const savingNow = previewImpact.isPending || createClosure.isPending || undefined;
  // One tap, one save: a repeat would be refused as out of date after the first one worked. That
  // holds until the list on screen has caught up with the save.
  const listBehindSave =
    inlineSaved?.venueId === scope.venueId && (v2?.version ?? 0) < (inlineSaved?.version ?? 0);
  const inlineSavingNow =
    saveConfig.isPending || reopenClosure.isPending || listBehindSave || undefined;

  const commitBlock = async (
    block: AvailabilityBlock,
    alongside: ClosureAlongsideV2 | undefined,
    decisions: ClosureDecision[]
  ) => {
    if (!scope.venueId || !v2) return;
    clearError();
    const body = {
      expectedVersion: v2.version,
      target: { kind: "block" as const, block },
      ...(alongside ? { alongside } : {}),
      decisions,
      ...(tellGivenBack ? { tellGivenBackGuests: true } : {}),
    };
    const payload = JSON.stringify(body);
    if (submitKeyRef.current?.payload !== payload) {
      submitKeyRef.current = { payload, key: crypto.randomUUID() };
    }
    try {
      await createClosure.mutateAsync({
        venueId: scope.venueId,
        idempotencyKey: submitKeyRef.current.key,
        body,
      });
      submitKeyRef.current = null;
      setDraft(null);
      setImpact(null);
      setConflictBlock(null);
      setChoices({});
      toast({ title: t("availabilityV2.blocks.saved"), variant: "success" });
    } catch (err) {
      const conflict = parseV2Conflict(err);
      if (conflict?.kind === "block_conflict") {
        const otherId = conflict.blockIds.find((id) => id !== block.id);
        const found = liveBlocks.find((b) => b.id === otherId) ?? null;
        setConflictBlock(found);
        setErrorKind(found ? "conflict" : "refresh");
        setError(
          found
            ? t("availabilityV2.common.overlaps", { span: ruleDates(found, format, t) })
            : t("availabilityV2.common.conflictRefresh")
        );
        return;
      }
      setErrorKind("save");
      setError(describeV2Refusal(err, t, { editing: Boolean(draft?.original) }));
    }
  };

  const handleReviewOrSave = async () => {
    if (!scope.venueId || !draft) return;
    const candidate = toBlock(draft);
    const alongside = replacingOriginal(draft);
    const localConflict = findConflictingBlock(
      liveBlocks.filter((b) => b.id !== draft.original?.id),
      candidate
    );
    if (localConflict) {
      setConflictBlock(localConflict);
      const span = ruleDates(localConflict, format, t);
      setErrorKind("conflict");
      setError(t("availabilityV2.common.overlaps", { span }));
      return;
    }
    setConflictBlock(null);
    clearError();
    // An edit is always previewed: it can reopen dates whose guests may want to know.
    if (!alongside && !blocksAffectingReservations(candidate)) {
      await commitBlock(candidate, alongside, []);
      return;
    }
    try {
      const preview = await previewImpact.mutateAsync({
        venueId: scope.venueId,
        target: { kind: "block", block: candidate },
        ...(alongside ? { alongside } : {}),
      });
      if (willHaveStepTwo(preview.groups, preview.givenBack)) {
        setImpact(preview);
        setChoices({});
        setTellGivenBack(false);
        return;
      }
      await commitBlock(candidate, alongside, []);
    } catch (err) {
      const conflict = parseV2Conflict(err);
      if (conflict?.kind === "block_conflict") {
        const otherId = conflict.blockIds.find((id) => id !== candidate.id);
        const found = liveBlocks.find((b) => b.id === otherId) ?? null;
        setConflictBlock(found);
        setErrorKind(found ? "conflict" : "refresh");
        setError(
          found
            ? t("availabilityV2.common.overlaps", { span: ruleDates(found, format, t) })
            : t("availabilityV2.common.conflictRefresh")
        );
        return;
      }
      setErrorKind("save");
      setError(describeV2Refusal(err, t, { editing: Boolean(draft.original) }));
    }
  };

  const handleConfirmStepTwo = async () => {
    if (!draft || !impact) return;
    const candidate = toBlock(draft);
    await commitBlock(candidate, replacingOriginal(draft), toDecisions(impact.groups, choices));
  };

  const handleToggleExcludedDate = async (block: AvailabilityBlock, date: string) => {
    if (inlineSavingNow || !scope.venueId || !v2 || !date) return;
    const updated = toggleExcludedDate(block, date);
    clearError();
    try {
      const { version } = await saveConfig.mutateAsync({
        venueId: scope.venueId,
        body: {
          expectedVersion: v2.version,
          changes: { upsert: { availabilityBlocks: [updated] }, remove: {} },
        },
      });
      setInlineSaved({ venueId: scope.venueId, version });
      setSkipDateInputs((prev) => ({ ...prev, [block.id]: "" }));
      toast({ title: t("availabilityV2.blocks.saved"), variant: "success" });
    } catch (err) {
      const conflict = parseV2Conflict(err);
      const other =
        conflict?.kind === "block_conflict"
          ? liveBlocks.find((b) => b.id !== block.id && conflict.blockIds.includes(b.id))
          : undefined;
      setErrorKind("save");
      setError(
        other
          ? t("availabilityV2.common.overlaps", { span: ruleDates(other, format, t) })
          : describeV2Refusal(err, t)
      );
    }
  };

  const handleSkipDate = (block: AvailabilityBlock, date: string) => {
    if (block.excludedDates.includes(date)) {
      setSkipDateInputs((prev) => ({ ...prev, [block.id]: "" }));
      return;
    }
    void handleToggleExcludedDate(block, date);
  };

  const handleRetryRefunds = async (ruleId: string) => {
    if (!scope.venueId) return;
    clearError();
    try {
      await retryRefunds.mutateAsync({ venueId: scope.venueId, ruleId });
    } catch (err) {
      setErrorKind("save");
      setError(describeV2Refusal(err, t));
    }
  };

  const handleLiftBlock = async (block: AvailabilityBlock) => {
    if (inlineSavingNow || !scope.venueId) return;
    clearError();
    try {
      const { version } = await reopenClosure.mutateAsync({
        venueId: scope.venueId,
        ruleId: block.id,
        tellCancelledGuests: false,
        seen: { kind: "block", block },
      });
      setInlineSaved({ venueId: scope.venueId, version });
      toast({ title: t("availabilityV2.blocks.saved"), variant: "success" });
    } catch (err) {
      setErrorKind("save");
      setError(describeV2Refusal(err, t));
    }
  };

  const hasUnsavedChanges = useUnsavedChanges(draft, draft !== null);

  if (!scope.venueId) {
    return (
      <div>
        <PageHeader title={t("availabilityV2.routes.blocks")} />
        <PageBody>
          <Text color="secondary">{t("availabilityV2.common.noVenue")}</Text>
        </PageBody>
      </div>
    );
  }

  if (blocksPage(configQuery.error, configQuery.data)) {
    return (
      <div>
        <PageHeader title={t("availabilityV2.routes.blocks")} />
        <PageBody>
          <ErrorRetryBanner
            title={t("availabilityV2.common.loadError")}
            error={describeV2Refusal(configQuery.error, t)}
            onRetry={() => void configQuery.refetch()}
          />
        </PageBody>
      </div>
    );
  }

  if (configQuery.isLoading || !v2) {
    return (
      <div role="status" aria-label={t("availabilityV2.common.loading")}>
        <PageHeader title={t("availabilityV2.routes.blocks")} />
        <PageBody>
          <SkeletonGroup>
            <Skeleton variant="text" lines={5} />
          </SkeletonGroup>
        </PageBody>
      </div>
    );
  }

  const summaryByRule = new Map((summaries.data ?? []).map((s) => [s.ruleId, s] as const));
  const candidate = draft ? toBlock(draft) : null;
  const broaderClosed =
    candidate && hasBroaderClosure(v2.config.dateExceptions, liveBlocks, candidate);
  const canConfirmStepTwo = impact ? decisionsReady(impact.groups, choices) : false;

  const targetSummary = (block: AvailabilityBlock): string => {
    switch (block.targetKind) {
      case "venue":
        return t("availabilityV2.blocks.targetVenue");
      case "service":
        return (
          services.find((s) => s.id === block.venueServiceId)?.name ??
          t("availabilityV2.blocks.targetService")
        );
      case "channel":
        return block.channels.map((ch) => t(`availability.close.what.channel.${ch}`)).join(", ");
      case "section": {
        const name =
          sections.find((s) => s.id === block.sectionId)?.name ??
          t("availabilityV2.blocks.targetSection");
        const count = countSectionTables(tables, block.sectionId);
        return `${name} · ${t("availabilityV2.blocks.sectionCount", { count })}`;
      }
      case "table":
        return `${t("availabilityV2.blocks.targetTable")} (${block.tableIds.length})`;
    }
  };

  return (
    <div data-testid="blocks-v2-page">
      <PageHeader
        title={t("availabilityV2.routes.blocks")}
        aside={
          scope.isManager ? (
            <div className={styles.headerActions}>
              {!activePause && (
                <Button
                  variant="secondary"
                  onClick={() =>
                    openNew({
                      targetKind: "channel",
                      channels: ["online"],
                      untilReopen: true,
                      allDay: true,
                      source: "pause",
                    })
                  }
                >
                  {t("availabilityV2.blocks.pauseOnline")}
                </Button>
              )}
              <Button variant="primary" onClick={() => openNew()}>
                {t("availabilityV2.blocks.add")}
              </Button>
            </div>
          ) : undefined
        }
        asideBesideTitle
      />
      <PageBody>
        <RefreshFailedBanner
          error={configQuery.error}
          data={configQuery.data}
          onRetry={() => void configQuery.refetch()}
        />

        {activePause && (
          <Alert variant="warning" title={t("availabilityV2.blocks.pauseActive")}>
            {scope.isManager && (
              <Button
                variant="secondary"
                size="sm"
                aria-disabled={inlineSavingNow}
                onClick={() => void handleLiftBlock(activePause)}
              >
                {t("availabilityV2.blocks.resumePause")}
              </Button>
            )}
          </Alert>
        )}

        {error && !draft && (
          <Alert variant="error" title={t("alertTitle.saveFailed")}>
            {error}
          </Alert>
        )}

        {liveBlocks.length === 0 ? (
          <EmptyState
            illustration="availability-blocks"
            heading={t("availabilityV2.blocks.empty")}
            description={t("availabilityV2.blocks.emptyDescription")}
            headingLevel={3}
          />
        ) : (
          <RuleList rules={liveBlocks} serviceDate={scope.serviceDate ?? scope.today}>
            {(block) => {
              const summary = summaryByRule.get(block.id);
              const isRepeating = (block.repeatWeekdays?.length ?? 0) > 0;
              const excluded = block.excludedDates ?? [];
              return (
                <li className={styles.card}>
                  <div className={styles.cardMeta}>
                    <div className={styles.tagRow}>
                      <Text variant="body">{targetSummary(block)}</Text>
                      <Tag>
                        {block.window
                          ? `${timeText(block.window.from)}–${
                              block.window.to === END_OF_SERVICE_DAY
                                ? t("availability.calendar.untilClose")
                                : timeText(block.window.to)
                            }`
                          : t("availabilityV2.blocks.windowAllDay")}
                      </Tag>
                      {block.source === "tonight" && (
                        <Tag>{t("availabilityV2.blocks.tonightTag")}</Tag>
                      )}
                    </div>
                    <Text variant="caption" color="secondary">
                      {block.endsOn
                        ? ruleDates(block, format, t)
                        : `${ruleDate(block.startsOn, format)} · ${t("availabilityV2.blocks.untilReopen")}`}
                      {isRepeating && ` · ${weekdaySummary(block.repeatWeekdays, format, t)}`}
                    </Text>
                    {isRepeating && scope.isManager && (
                      <Stack gap="xs">
                        <div className={styles.rowActions}>
                          <Input
                            type="date"
                            aria-label={t("availabilityV2.blocks.skipDate")}
                            value={skipDateInputs[block.id] ?? ""}
                            onChange={(e) =>
                              setSkipDateInputs((prev) => ({ ...prev, [block.id]: e.target.value }))
                            }
                          />
                          <Button
                            variant="secondary"
                            size="sm"
                            disabled={!skipDateInputs[block.id]}
                            aria-disabled={inlineSavingNow}
                            onClick={() => handleSkipDate(block, skipDateInputs[block.id] ?? "")}
                          >
                            {t("availabilityV2.blocks.skipDate")}
                          </Button>
                        </div>
                        {excluded.length > 0 && (
                          <div className={styles.tagRow}>
                            <Text variant="caption" color="secondary">
                              {t("availabilityV2.blocks.skippedDates")}:
                            </Text>
                            {excluded.map((d) => (
                              <Button
                                key={d}
                                variant="secondary"
                                size="sm"
                                aria-disabled={inlineSavingNow}
                                onClick={() => void handleToggleExcludedDate(block, d)}
                              >
                                {t("availabilityV2.blocks.restoreDate")} {ruleDate(d, format)}
                              </Button>
                            ))}
                          </div>
                        )}
                      </Stack>
                    )}
                  </div>
                  <div className={styles.rowActions}>
                    {summary && summary.unreachable > 0 && (
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => setCallListRuleId(block.id)}
                      >
                        {t("availabilityV2.common.callList")}
                      </Button>
                    )}
                    {scope.isManager &&
                      summary &&
                      summary.refundPending + summary.refundFailed > 0 && (
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => void handleRetryRefunds(block.id)}
                        >
                          {t("availabilityV2.common.retryRefunds")}
                        </Button>
                      )}
                    {scope.isManager && (
                      <>
                        <Button variant="secondary" size="sm" onClick={() => openEdit(block)}>
                          {t("availabilityV2.blocks.edit")}
                        </Button>
                        <Button variant="secondary" size="sm" onClick={() => setReopening(block)}>
                          {t("availabilityV2.blocks.reopen")}
                        </Button>
                      </>
                    )}
                  </div>
                </li>
              );
            }}
          </RuleList>
        )}

        {draft && (
          <Drawer
            open
            onClose={() => {
              if (savingNow) return;
              setDraft(null);
              setImpact(null);
              setConflictBlock(null);
              clearError();
            }}
            hasUnsavedChanges={hasUnsavedChanges && !savingNow}
            title={t("availabilityV2.blocks.add")}
            footer={
              <div className={styles.drawerFooter}>
                <Button
                  variant="secondary"
                  aria-disabled={savingNow}
                  onClick={() => {
                    if (savingNow) return;
                    if (impact) {
                      setImpact(null);
                      setTellGivenBack(false);
                    } else {
                      setDraft(null);
                      clearError();
                    }
                  }}
                >
                  {t("availabilityV2.common.cancel")}
                </Button>
                {impact ? (
                  <Button
                    variant="primary"
                    disabled={!canConfirmStepTwo || createClosure.isPending}
                    onClick={() => void handleConfirmStepTwo()}
                  >
                    {t("availabilityV2.common.confirm")}
                  </Button>
                ) : (
                  <Button
                    variant="primary"
                    disabled={
                      !isBlockDraftValid(draft) ||
                      previewImpact.isPending ||
                      createClosure.isPending
                    }
                    onClick={() => void handleReviewOrSave()}
                  >
                    {t("availabilityV2.blocks.save")}
                  </Button>
                )}
              </div>
            }
          >
            <Stack gap="md">
              {error && (
                <Alert
                  variant="error"
                  title={
                    errorKind === "conflict" || errorKind === "refresh"
                      ? t("availabilityV2.blocks.conflictTitle")
                      : t("alertTitle.saveFailed")
                  }
                >
                  <Stack gap="sm">
                    <Text>{error}</Text>
                    {errorKind === "refresh" && (
                      <div className={styles.rowActions}>
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => {
                            clearError();
                            void configQuery.refetch();
                          }}
                        >
                          {t("errorPage.broken.action")}
                        </Button>
                      </div>
                    )}
                    {conflictBlock && (
                      <div className={styles.rowActions}>
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => openEdit(conflictBlock)}
                        >
                          {t("availabilityV2.blocks.editExisting")}
                        </Button>
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => {
                            setConflictBlock(null);
                            clearError();
                          }}
                        >
                          {t("availabilityV2.blocks.adjustWindow")}
                        </Button>
                      </div>
                    )}
                  </Stack>
                </Alert>
              )}

              {broaderClosed && !impact && (
                <Alert variant="warning" title={t("availability.closureOverlap.alreadyTitle")}>
                  <Text>{t("availability.closureOverlap.alreadyHint")}</Text>
                </Alert>
              )}

              {impact ? (
                <Stack gap="md">
                  {impact.givenBack && (
                    <GivenBackChoice
                      guests={impact.givenBack.guests}
                      tell={tellGivenBack}
                      onChange={setTellGivenBack}
                    />
                  )}
                  <CloseStepTwo
                    venueId={scope.venueId}
                    impact={impact}
                    choices={choices}
                    onChoose={(key, choice) => setChoices((prev) => ({ ...prev, [key]: choice }))}
                    urgent={isUrgent(
                      {
                        startsOn: draft.startsOn,
                        endsOn: draft.untilReopen ? null : draft.endsOn || draft.startsOn,
                        repeatWeekdays: draft.repeatWeekdays,
                        fromMinute: draft.allDay
                          ? null
                          : (parseTimeMinutes(draft.fromTime) ?? 1020),
                      },
                      scope.today,
                      minutesOfDayIn(now, scope.timezone)
                    )}
                    guestMessage={draft.guestMessage}
                  />
                </Stack>
              ) : (
                <>
                  <Select
                    label={t("availabilityV2.blocks.targetLabel")}
                    value={draft.targetKind}
                    options={[
                      { value: "venue", label: t("availabilityV2.blocks.targetVenue") },
                      { value: "service", label: t("availabilityV2.blocks.targetService") },
                      { value: "channel", label: t("availabilityV2.blocks.targetChannel") },
                      { value: "section", label: t("availabilityV2.blocks.targetSection") },
                      { value: "table", label: t("availabilityV2.blocks.targetTable") },
                    ]}
                    onChange={(value) =>
                      setDraft({ ...draft, targetKind: value as AvailabilityBlockTarget })
                    }
                  />

                  {draft.targetKind === "service" && (
                    <Select
                      label={t("availabilityV2.blocks.targetService")}
                      value={draft.venueServiceId}
                      options={services.map((s) => ({ value: s.id, label: s.name }))}
                      onChange={(venueServiceId) => setDraft({ ...draft, venueServiceId })}
                    />
                  )}

                  {draft.targetKind === "channel" && (
                    <div className={styles.rowActions}>
                      {(["online", "phone", "waitlist"] as const).map((ch) => (
                        <Checkbox
                          key={ch}
                          label={t(`availability.close.what.channel.${ch}`)}
                          checked={draft.channels.includes(ch)}
                          onCheckedChange={(checked) =>
                            setDraft({
                              ...draft,
                              channels: checked
                                ? [...new Set([...draft.channels, ch])]
                                : draft.channels.filter((c) => c !== ch),
                            })
                          }
                        />
                      ))}
                    </div>
                  )}

                  {draft.targetKind === "section" &&
                    (sections.length === 0 ? (
                      <Text color="secondary">{t("availabilityV2.blocks.noSections")}</Text>
                    ) : (
                      <Select
                        label={t("availabilityV2.blocks.targetSection")}
                        value={draft.sectionId}
                        options={sections.map((s) => ({
                          value: s.id,
                          label: `${s.name} (${t("availabilityV2.blocks.sectionCount", { count: countSectionTables(tables, s.id) })})`,
                        }))}
                        onChange={(sectionId) => setDraft({ ...draft, sectionId })}
                      />
                    ))}

                  {draft.targetKind === "table" &&
                    (tables.length === 0 ? (
                      <Text color="secondary">{t("availabilityV2.blocks.noTables")}</Text>
                    ) : (
                      <div className={styles.tableGrid}>
                        {tables.map((tbl) => (
                          <Checkbox
                            key={tbl.id}
                            label={tbl.name}
                            checked={draft.tableIds.includes(tbl.id)}
                            onCheckedChange={(checked) =>
                              setDraft({
                                ...draft,
                                tableIds: checked
                                  ? [...new Set([...draft.tableIds, tbl.id])]
                                  : draft.tableIds.filter((id) => id !== tbl.id),
                              })
                            }
                          />
                        ))}
                      </div>
                    ))}

                  <div className={styles.formGrid}>
                    <Input
                      label={t("availabilityV2.blocks.startsOn")}
                      type="date"
                      value={draft.startsOn}
                      onChange={(e) => {
                        const startsOn = e.target.value;
                        const endsOn = draft.endsOn < startsOn ? startsOn : draft.endsOn;
                        setDraft({ ...draft, startsOn, endsOn });
                      }}
                    />
                    {!draft.untilReopen && (
                      <Input
                        label={t("availabilityV2.blocks.endsOn")}
                        type="date"
                        value={draft.endsOn}
                        onChange={(e) => setDraft({ ...draft, endsOn: e.target.value })}
                      />
                    )}
                  </div>

                  <Checkbox
                    label={t("availabilityV2.blocks.untilReopen")}
                    checked={draft.untilReopen}
                    onCheckedChange={(untilReopen) => setDraft({ ...draft, untilReopen })}
                  />

                  <Checkbox
                    label={t("availabilityV2.blocks.windowAllDay")}
                    checked={draft.allDay}
                    onCheckedChange={(allDay) => setDraft({ ...draft, allDay })}
                  />

                  {!draft.allDay && (
                    <div className={styles.formGrid}>
                      <Input
                        label={t("availabilityV2.blocks.windowFrom")}
                        value={draft.fromTime}
                        onChange={(e) => setDraft({ ...draft, fromTime: e.target.value })}
                      />
                      {!draft.untilClose && (
                        <Input
                          label={t("availabilityV2.blocks.windowTo")}
                          value={draft.toTime}
                          onChange={(e) => setDraft({ ...draft, toTime: e.target.value })}
                        />
                      )}
                      <Checkbox
                        label={t("availabilityV2.blocks.windowUntilClose")}
                        checked={draft.untilClose}
                        onCheckedChange={(untilClose) => setDraft({ ...draft, untilClose })}
                      />
                    </div>
                  )}

                  <div className={styles.weekdayChips}>
                    {WEEKDAY_ORDER.map((d) => {
                      // 2027-01-03 is a Sunday (weekday 0) through 2027-01-09 Saturday (weekday 6).
                      const label = format.formatCalendarDate(`2027-01-0${3 + d}`, {
                        weekday: "short",
                      });
                      return (
                        <Checkbox
                          key={d}
                          label={label}
                          checked={draft.repeatWeekdays.includes(d)}
                          onCheckedChange={(checked) =>
                            setDraft({
                              ...draft,
                              repeatWeekdays: checked
                                ? [...new Set([...draft.repeatWeekdays, d])].sort()
                                : draft.repeatWeekdays.filter((x) => x !== d),
                            })
                          }
                        />
                      );
                    })}
                  </div>

                  <Input
                    label={t("availabilityV2.blocks.guestMessage")}
                    value={draft.guestMessage}
                    onChange={(e) => setDraft({ ...draft, guestMessage: e.target.value })}
                  />
                  <Input
                    label={t("availabilityV2.blocks.staffNote")}
                    value={draft.staffNote}
                    onChange={(e) => setDraft({ ...draft, staffNote: e.target.value })}
                  />
                </>
              )}
            </Stack>
          </Drawer>
        )}

        {reopening && (
          <ResumePauseDialog
            venueId={scope.venueId}
            state={v2}
            rule={reopening}
            today={scope.today}
            onClose={() => setReopening(null)}
          />
        )}

        {callListRuleId && (
          <CallListDialog
            venueId={scope.venueId}
            ruleId={callListRuleId}
            onClose={() => setCallListRuleId(null)}
          />
        )}
      </PageBody>
    </div>
  );
}

AvailabilityBlocksPage.displayName = "AvailabilityBlocksPage";
