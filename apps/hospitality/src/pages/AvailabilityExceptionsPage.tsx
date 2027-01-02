import { useEffect, useMemo, useRef, useState } from "react";
import { servicesWithSeating } from "@mbe/availability";
import { useTranslation } from "react-i18next";
import { useNavigate, useSearchParams } from "react-router";
import {
  Alert,
  Button,
  Checkbox,
  Dialog,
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
  AvailabilityConfigV2,
  ClosureAlongsideV2,
  ClosureDecision,
  ClosureImpact,
  DateException,
  DateExceptionKind,
  DateExceptionServiceV2,
  ServiceRulesV2,
} from "@mbe/types";
import {
  ServicePartyAndDurationFields,
  durationRulesToDraft,
  getServiceRulesDraftError,
  parseDurationRulesDraft,
  parsePartyRangeDraft,
  partyRangeToDraft,
  type DurationRuleDraft,
  type PartyRangeDraft,
} from "../components/availability/ServicePartyAndDurationFields.js";
import {
  useAvailabilityConfigV2,
  useCreateClosureV2,
  usePreviewClosureImpactV2,
  useReopenClosureV2,
} from "../hooks/useAvailabilityV2.js";
import { useClosureSummaries, useRetryClosureRefunds } from "../hooks/useClosures.js";
import { useAvailabilityScope } from "../hooks/useAvailabilityScope.js";
import { useFocusAfter } from "../hooks/useFocusAfter.js";
import { useVenueFormat } from "../hooks/useVenueFormat.js";
import { useNow } from "../hooks/useNow.js";
import { minutesOfDayIn } from "../utils/service-day.js";
import { ErrorRetryBanner } from "../components/ErrorRetryBanner.js";
import { RefreshFailedBanner } from "../components/RefreshFailedBanner.js";
import { blocksPage } from "../lib/blocks-page.js";
import { PageBody } from "../components/PageBody.js";
import { PageHeader } from "../components/PageHeader.js";
import { CallListDialog } from "../components/availability/CallListDialog.js";
import { RuleList } from "../components/availability/RuleList.js";
import { CloseStepTwo } from "../components/availability/CloseStepTwo.js";
import {
  toClock,
  type LinkedTimes,
} from "../components/availability/service-fields/service-times.js";
import {
  EditedTimesRow,
  editedHoursOf,
  editedTimesOf,
} from "../components/availability/service-fields/EditedTimesRow.js";
import { GivenBackChoice } from "../components/availability/GivenBackChoice.js";
import { UpcomingHolidays } from "../components/availability/UpcomingHolidays.js";
import type { HolidaySheetRequest } from "../components/availability/use-holiday-decision.js";
import {
  availabilityPath,
  readSeatingRequest,
  withoutSeatingRequest,
} from "../components/availability/availability-address.js";
import {
  decisionsReady,
  isUrgent,
  toDecisions,
  willHaveStepTwo,
  type ChoiceMap,
} from "../components/availability/close-draft.js";
import {
  buildReplaceExceptionAlongside,
  buildTrimExceptionAlongside,
  findConflictingException,
  isMetadataOnlyException,
  regularServicesOn,
} from "../components/availability/v2/exceptions-v2.js";
import { ruleDates } from "../components/availability/rule-subjects.js";
import { describeV2Refusal, parseV2Conflict } from "../components/availability/v2/conflict-v2.js";
import { editedSource } from "../components/availability/v2/edited-source.js";
import { getAlternateSchedules } from "../components/availability/v2/schedule-v2.js";
import { useUnsavedChanges } from "../hooks/useUnsavedChanges.js";
import styles from "./AvailabilityV2Pages.module.css";

interface ExceptionRequest extends HolidaySheetRequest {
  /** Opens the next date of a set once this one is saved; the request settles after the last. */
  readonly openNext?: () => void;
}

interface ExceptionServiceDraft {
  readonly base: DateExceptionServiceV2;
  readonly times: LinkedTimes;
  readonly partyRange: PartyRangeDraft;
  readonly durationRules: DurationRuleDraft[];
}

interface ExceptionDraft {
  id: string;
  kind: DateExceptionKind;
  startsOn: string;
  endsOn: string;
  openEnded: boolean;
  scheduleId: string;
  pacingCap: string;
  /** `null` until a service is edited: the day then keeps following its regular hours. */
  services: ExceptionServiceDraft[] | null;
  guestMessage: string;
  staffNote: string;
  /** The seating "Apply this seating" added, in service-day minutes. */
  addedSeating?: number;
  original?: DateException;
}

function toExceptionServiceDrafts(
  services: readonly DateExceptionServiceV2[] | null | undefined
): ExceptionServiceDraft[] {
  if (!services) return [];
  return services.map((svc) => ({
    base: svc,
    times: editedTimesOf(svc),
    partyRange: partyRangeToDraft(svc.rules?.partyRange),
    durationRules: durationRulesToDraft(svc.rules?.durationRules),
  }));
}

function serializeExceptionService(item: ExceptionServiceDraft): DateExceptionServiceV2 {
  const { partyRange: _oldRange, durationRules: _oldRules, ...restRules } = item.base.rules ?? {};
  const partyRange = parsePartyRangeDraft(item.partyRange);
  const durationRules = parseDurationRulesDraft(item.durationRules);
  const hasRest = restRules.pacing !== undefined || restRules.bufferMinutes !== undefined;
  const rules: ServiceRulesV2 | undefined =
    hasRest || partyRange || durationRules
      ? {
          version: 1,
          ...restRules,
          ...(partyRange ? { partyRange } : {}),
          ...(durationRules ? { durationRules } : {}),
        }
      : undefined;
  const { rules: _baseRules, ...baseWithoutRules } = item.base;
  return {
    ...baseWithoutRules,
    ...editedHoursOf(item.times),
    ...(rules ? { rules } : {}),
  };
}

/** What the form does not show of the exception being edited. */
function keptOf(original: DateException | undefined) {
  return original?.holidayKey ? { holidayKey: original.holidayKey } : {};
}

function keptReleaseOf(original: DateException | undefined) {
  return original && original.kind !== "closed" && original.bookingOpensAt
    ? { bookingOpensAt: original.bookingOpensAt }
    : {};
}

/** What the day runs without this exception. */
const regularOf = (draft: ExceptionDraft, config: AvailabilityConfigV2) =>
  draft.startsOn
    ? regularServicesOn(
        config,
        { startsOn: draft.startsOn, endsOn: draft.endsOn || draft.startsOn },
        draft.original?.id
      )
    : { services: [], borrowed: false };

/** The services the form shows: the edited ones, else the ones the day runs without this exception. */
const shownServices = (draft: ExceptionDraft, config: AvailabilityConfigV2) =>
  draft.services ??
  (inheritsHours(draft, config) && regularOf(draft, config).borrowed
    ? []
    : toExceptionServiceDrafts(regularOf(draft, config).services));

const pacingCapOf = (draft: ExceptionDraft) => {
  const cap = Number(draft.pacingCap);
  return cap > 0 && (draft.endsOn || draft.startsOn) === draft.startsOn ? cap : null;
};

/**
 * Whether the exception is saved without hours of its own. It must say something, so hours left
 * alone are only inherited beside a cap or a release time. A day that runs nothing has none to
 * inherit, so a new exception saves the hours shown; one saved without hours stays that way.
 */
function inheritsHours(draft: ExceptionDraft, config: AvailabilityConfigV2): boolean {
  const { original } = draft;
  const special = original?.kind === "different_hours" ? original : null;
  if (draft.services !== null) return false;
  if (pacingCapOf(draft) === null && !special?.bookingOpensAt) return false;
  const sameDates =
    special?.startsOn === draft.startsOn && special.endsOn === (draft.endsOn || draft.startsOn);
  return (sameDates && !special.services) || !regularOf(draft, config).borrowed;
}

/** A Tonight change edited past its own night, or into another kind, is an ordinary exception. */
const sourceOf = (draft: ExceptionDraft) =>
  editedSource(draft.original, {
    startsOn: draft.startsOn,
    endsOn:
      draft.kind === "use_schedule" && draft.openEnded ? null : draft.endsOn || draft.startsOn,
    kindChanged: draft.original?.kind !== draft.kind,
  });

function toException(draft: ExceptionDraft, config: AvailabilityConfigV2): DateException {
  if (draft.kind === "closed") {
    return {
      id: draft.id,
      kind: "closed",
      startsOn: draft.startsOn,
      endsOn: draft.endsOn || draft.startsOn,
      ...sourceOf(draft),
      ...keptOf(draft.original),
      ...(draft.guestMessage.trim() ? { guestMessage: draft.guestMessage.trim() } : {}),
      ...(draft.staffNote.trim() ? { staffNote: draft.staffNote.trim() } : {}),
    };
  }
  if (draft.kind === "use_schedule") {
    return {
      id: draft.id,
      kind: "use_schedule",
      startsOn: draft.startsOn,
      endsOn: draft.openEnded ? null : draft.endsOn || draft.startsOn,
      scheduleId: draft.scheduleId,
      ...sourceOf(draft),
      ...keptOf(draft.original),
      ...keptReleaseOf(draft.original),
      ...(draft.guestMessage.trim() ? { guestMessage: draft.guestMessage.trim() } : {}),
      ...(draft.staffNote.trim() ? { staffNote: draft.staffNote.trim() } : {}),
    };
  }
  const pacingCap = pacingCapOf(draft);
  const servicesPayload = inheritsHours(draft, config)
    ? null
    : {
        version: 1 as const,
        services: shownServices(draft, config).map(serializeExceptionService),
      };
  return {
    id: draft.id,
    kind: "different_hours",
    startsOn: draft.startsOn,
    endsOn: draft.endsOn || draft.startsOn,
    services: servicesPayload,
    ...(pacingCap !== null ? { pacingCap } : {}),
    ...sourceOf(draft),
    ...keptOf(draft.original),
    ...keptReleaseOf(draft.original),
    ...(draft.guestMessage.trim() ? { guestMessage: draft.guestMessage.trim() } : {}),
    ...(draft.staffNote.trim() ? { staffNote: draft.staffNote.trim() } : {}),
  };
}

/** The rows a save changes beside its own: the one an edit replaces, or `chosen` for a conflict. */
const alongsideOf = (
  draft: ExceptionDraft,
  chosen: ClosureAlongsideV2 | undefined
): ClosureAlongsideV2 | undefined =>
  draft.original ? buildReplaceExceptionAlongside(draft.original) : chosen;

/**
 * ADR-041 Concept 2 (Date exceptions): DateException CRUD (`closed`,
 * `different_hours`, `use_schedule`), UpcomingHolidays, ADR-044 `exception_conflict`
 * recovery (replace / trim / adjust dates), Step 2 closure outcomes (`CloseStepTwo`),
 * Call List, Retry Refunds, and single-date range reopen.
 */
export function AvailabilityExceptionsPage() {
  const { t } = useTranslation();
  const format = useVenueFormat();
  const scope = useAvailabilityScope();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const { toast } = useToast();
  const now = useNow();
  const { focusAfter } = useFocusAfter();
  useEffect(() => focusAfter({ kind: "pageHeading" }), [focusAfter]);

  const configQuery = useAvailabilityConfigV2({ venueId: scope.venueId });
  const summaries = useClosureSummaries({ venueId: scope.venueId });
  const previewImpact = usePreviewClosureImpactV2();
  const createClosure = useCreateClosureV2();
  const reopenClosure = useReopenClosureV2();
  const retryRefunds = useRetryClosureRefunds();

  // Pre-open drawer when navigated from Weekly Schedules "Apply to dates…"
  const requestedSchedule = params.get("useSchedule");
  const servicesRef = useRef<HTMLDivElement>(null);
  const [draft, setDraft] = useState<ExceptionDraft | null>(() =>
    requestedSchedule && scope.isManager
      ? {
          id: crypto.randomUUID(),
          kind: "use_schedule",
          startsOn: scope.today,
          endsOn: scope.today,
          openEnded: false,
          scheduleId: requestedSchedule,
          pacingCap: "",
          services: null,
          guestMessage: "",
          staffNote: "",
        }
      : null
  );
  const [alongside, setAlongside] = useState<ClosureAlongsideV2 | undefined>(undefined);
  const [conflictWith, setConflictWith] = useState<DateException | null>(null);
  const [impact, setImpact] = useState<ClosureImpact | null>(null);
  const [choices, setChoices] = useState<ChoiceMap>({});
  const [tellGivenBack, setTellGivenBack] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorKind, setErrorKind] = useState<"conflict" | "refresh" | "save" | null>(null);
  const [reopening, setReopening] = useState<{
    exception: DateException;
    mode: "single" | "all";
    singleDate: string;
    tellCancelled: boolean;
    onDone?: () => void;
  } | null>(null);
  const [holidayRequest, setHolidayRequest] = useState<ExceptionRequest | null>(null);
  const [callListRuleId, setCallListRuleId] = useState<string | null>(null);
  const submitKeyRef = useRef<{ signature: string; key: string } | null>(null);
  // The request the open drawer serves: cleared on cancel, so a save still in flight then does not
  // open the next date.
  const requestRef = useRef<ExceptionRequest | null>(null);
  // The version our last save left, which the reloaded config can lag behind.
  const savedVersionRef = useRef<{ venueId: string; version: number } | null>(null);

  const v2 = configQuery.data ?? null;
  const alternates = useMemo(() => (v2 ? getAlternateSchedules(v2.config) : []), [v2]);
  const liveExceptions = useMemo(
    () =>
      (v2?.config.dateExceptions ?? [])
        .filter((e) => !e.deletedAt)
        .sort((a, b) => a.startsOn.localeCompare(b.startsOn)),
    [v2]
  );

  const clearError = () => {
    setError(null);
    setErrorKind(null);
  };

  const newDraft = (preset?: Partial<ExceptionDraft>): ExceptionDraft => ({
    id: crypto.randomUUID(),
    kind: "closed",
    startsOn: scope.today,
    endsOn: scope.today,
    openEnded: false,
    scheduleId: alternates[0]?.id ?? "",
    pacingCap: "",
    services: null,
    guestMessage: "",
    staffNote: "",
    ...preset,
  });

  const editDraft = (ex: DateException): ExceptionDraft => ({
    // An edit saves a new exception and removes this one: the server never takes an id twice.
    id: crypto.randomUUID(),
    kind: ex.kind,
    startsOn: ex.startsOn,
    endsOn: ex.endsOn ?? ex.startsOn,
    openEnded: ex.kind === "use_schedule" && !ex.endsOn,
    scheduleId: ex.kind === "use_schedule" ? ex.scheduleId : (alternates[0]?.id ?? ""),
    pacingCap: ex.kind === "different_hours" && ex.pacingCap ? String(ex.pacingCap) : "",
    services:
      ex.kind === "different_hours" && ex.services
        ? toExceptionServiceDrafts(ex.services.services)
        : null,
    guestMessage: ex.guestMessage ?? "",
    staffNote: ex.staffNote ?? "",
    original: ex,
  });

  /** That date's hours with the seating added, on top of the special hours it already has. */
  const seatingDraft = (
    config: AvailabilityConfigV2,
    { date, minute }: { readonly date: string; readonly minute: number }
  ): ExceptionDraft => {
    const existing = liveExceptions.find(
      (e) => e.kind === "different_hours" && e.startsOn === date && e.endsOn === date
    );
    const draftForDate = existing
      ? editDraft(existing)
      : newDraft({ kind: "different_hours", startsOn: date, endsOn: date });
    const added = servicesWithSeating(config, date, minute);
    if (!added) return draftForDate;
    return {
      ...draftForDate,
      services: toExceptionServiceDrafts(added.services),
      addedSeating: added.minute,
    };
  };

  const openNew = (preset?: Partial<ExceptionDraft>, request?: ExceptionRequest) => {
    submitKeyRef.current = null;
    clearError();
    setConflictWith(null);
    setAlongside(undefined);
    setImpact(null);
    setChoices({});
    setTellGivenBack(false);
    setHolidayRequest(request ?? null);
    requestRef.current = request ?? null;
    setDraft(newDraft(preset));
  };

  /** Holidays are not adjacent, so each gets its own exception: saving one opens the next. */
  const closeDates = (rows: readonly { date: string }[], request: HolidaySheetRequest) => {
    const [first, ...rest] = rows;
    if (!first) return;
    openNew(
      { kind: "closed", startsOn: first.date, endsOn: first.date },
      rest.length > 0 ? { ...request, openNext: () => closeDates(rest, request) } : request
    );
  };

  const openEdit = (ex: DateException) => {
    submitKeyRef.current = null;
    clearError();
    setConflictWith(null);
    setAlongside(undefined);
    setImpact(null);
    setChoices({});
    setTellGivenBack(false);
    setHolidayRequest(null);
    setDraft(editDraft(ex));
  };

  // "Apply this seating" on the Home page asks for a date's hours with the seating added, to review.
  // It asks once: the request leaves the address as the form opens, so closing the form, a reload or
  // Back does not bring it back.
  const seatingRequest = readSeatingRequest(params);
  const seatingReady = seatingRequest !== null && v2 !== null && !scope.rolePending;
  const [seatingOpened, setSeatingOpened] = useState(false);
  if (seatingReady && !seatingOpened) {
    setSeatingOpened(true);
    if (scope.isManager) setDraft(seatingDraft(v2.config, seatingRequest));
  }
  useEffect(() => {
    if (seatingReady) setParams(withoutSeatingRequest, { replace: true });
  }, [seatingReady, setParams]);

  // A form being saved cannot be cancelled any more (ADR-057 rule 4). Saving starts with the
  // preview, which goes straight on to the save when no booking is affected.
  const savingNow = previewImpact.isPending || createClosure.isPending || undefined;
  const closeDrawer = () => {
    if (savingNow) return;
    submitKeyRef.current = null;
    setDraft(null);
    setImpact(null);
    setAlongside(undefined);
    setConflictWith(null);
    setTellGivenBack(false);
    clearError();
    const pending = holidayRequest;
    setHolidayRequest(null);
    requestRef.current = null;
    pending?.onSettled();
  };

  const commitException = async (
    exception: DateException,
    nextAlongside: ClosureAlongsideV2 | undefined,
    decisions: ClosureDecision[]
  ) => {
    if (!scope.venueId || !v2) return;
    clearError();
    const saved = savedVersionRef.current;
    const expectedVersion =
      saved?.venueId === scope.venueId ? Math.max(v2.version, saved.version) : v2.version;
    const signature = JSON.stringify({
      expectedVersion,
      exception,
      alongside: nextAlongside,
      decisions,
      tellGivenBack,
    });
    const idempotencyKey =
      submitKeyRef.current?.signature === signature
        ? submitKeyRef.current.key
        : crypto.randomUUID();
    submitKeyRef.current = { signature, key: idempotencyKey };
    try {
      const result = await createClosure.mutateAsync({
        venueId: scope.venueId,
        idempotencyKey,
        body: {
          expectedVersion,
          target: { kind: "exception", exception },
          ...(nextAlongside ? { alongside: nextAlongside } : {}),
          decisions,
          ...(tellGivenBack ? { tellGivenBackGuests: true } : {}),
        },
      });
      savedVersionRef.current = { venueId: scope.venueId, version: result.version };
      submitKeyRef.current = null;
      const pending = holidayRequest;
      setHolidayRequest(null);
      setDraft(null);
      setImpact(null);
      setAlongside(undefined);
      setConflictWith(null);
      setChoices({});
      setTellGivenBack(false);
      toast({ title: t("availabilityV2.exceptions.saved"), variant: "success" });
      if (pending?.openNext && requestRef.current === pending) {
        pending.openNext();
      } else if (pending) {
        void Promise.resolve(pending.afterSaved?.())
          .catch(() => {})
          .finally(() => pending.onSettled());
      }
    } catch (err) {
      const conflict = parseV2Conflict(err);
      if (conflict?.kind === "exception_conflict") {
        submitKeyRef.current = null;
        const otherId = conflict.exceptionIds.find((id) => id !== exception.id);
        const found = liveExceptions.find((e) => e.id === otherId) ?? null;
        setConflictWith(found);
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

  const handleReviewOrSave = async (overrideAlongside?: ClosureAlongsideV2) => {
    if (!scope.venueId || !draft || !v2) return;
    const candidate = toException(draft, v2.config);
    const activeAlongside = overrideAlongside ?? alongside;
    const sent = alongsideOf(draft, activeAlongside);
    if (!activeAlongside) {
      const localConflict = findConflictingException(
        liveExceptions.filter((e) => e.id !== draft.original?.id),
        candidate
      );
      if (localConflict) {
        setConflictWith(localConflict);
        const span = ruleDates(localConflict, format, t);
        setErrorKind("conflict");
        setError(t("availabilityV2.common.overlaps", { span }));
        return;
      }
    }
    setConflictWith(null);
    clearError();
    try {
      const preview = await previewImpact.mutateAsync({
        venueId: scope.venueId,
        target: { kind: "exception", exception: candidate },
        ...(sent ? { alongside: sent } : {}),
      });
      if (willHaveStepTwo(preview.groups, preview.givenBack)) {
        setAlongside(activeAlongside);
        setImpact(preview);
        setChoices({});
        setTellGivenBack(false);
        return;
      }
      await commitException(candidate, sent, []);
    } catch (err) {
      const conflict = parseV2Conflict(err);
      if (conflict?.kind === "exception_conflict") {
        submitKeyRef.current = null;
        const otherId = conflict.exceptionIds.find((id) => id !== candidate.id);
        const found = liveExceptions.find((e) => e.id === otherId) ?? null;
        setConflictWith(found);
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
    if (!draft || !impact || !v2) return;
    const candidate = toException(draft, v2.config);
    await commitException(
      candidate,
      alongsideOf(draft, alongside),
      toDecisions(impact.groups, choices)
    );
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

  const reopeningNow = reopenClosure.isPending || undefined;
  const closeReopen = () => {
    if (reopeningNow) return;
    setReopening(null);
    clearError();
  };

  const handleReopenConfirm = async () => {
    if (reopeningNow) return;
    if (!scope.venueId || !reopening) return;
    if (reopening.mode === "single" && !reopening.singleDate) return;
    clearError();
    try {
      await reopenClosure.mutateAsync({
        venueId: scope.venueId,
        ruleId: reopening.exception.id,
        tellCancelledGuests: reopening.tellCancelled,
        seen: { kind: "exception", exception: reopening.exception },
        ...(reopening.mode === "single" ? { date: reopening.singleDate } : {}),
      });
      const onDone = reopening.onDone;
      setReopening(null);
      toast({ title: t("availabilityV2.exceptions.saved"), variant: "success" });
      onDone?.();
    } catch (err) {
      setErrorKind("save");
      setError(describeV2Refusal(err, t, { editing: true }));
    }
  };

  // Closing a set of holidays opens the next one as this one saves, so each request is its own form.
  const hasUnsavedChanges = useUnsavedChanges(draft, draft && (holidayRequest ?? "own"));

  if (!scope.venueId) {
    return (
      <div>
        <PageHeader title={t("availabilityV2.routes.exceptions")} />
        <PageBody>
          <Text color="secondary">{t("availabilityV2.common.noVenue")}</Text>
        </PageBody>
      </div>
    );
  }

  if (blocksPage(configQuery.error, configQuery.data)) {
    return (
      <div>
        <PageHeader title={t("availabilityV2.routes.exceptions")} />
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
        <PageHeader title={t("availabilityV2.routes.exceptions")} />
        <PageBody>
          <SkeletonGroup>
            <Skeleton variant="text" lines={5} />
          </SkeletonGroup>
        </PageBody>
      </div>
    );
  }

  const summaryByRule = new Map((summaries.data ?? []).map((s) => [s.ruleId, s] as const));
  const candidate = draft ? toException(draft, v2.config) : null;
  const services = draft ? shownServices(draft, v2.config) : [];
  // Said only while the service it went to is still in the form.
  const addsSeating = services.some(
    ({ base: { seating } }) =>
      "fixed" in seating && seating.fixed.some((minute) => minute === draft?.addedSeating)
  );
  const editService = (index: number, patch: Partial<ExceptionServiceDraft>) =>
    draft &&
    setDraft({
      ...draft,
      services: services.map((s, i) => (i === index ? { ...s, ...patch } : s)),
    });
  const trimAlongside =
    conflictWith && candidate && !draft?.original
      ? buildTrimExceptionAlongside(conflictWith, candidate)
      : null;
  const canConfirmStepTwo = impact ? decisionsReady(impact.groups, choices) : false;

  return (
    <div data-testid="exceptions-v2-page">
      <PageHeader
        title={t("availabilityV2.routes.exceptions")}
        aside={
          scope.isManager ? (
            <Button variant="primary" onClick={() => openNew()}>
              {t("availabilityV2.exceptions.add")}
            </Button>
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

        {error && !draft && !reopening && (
          <Alert variant="error" title={t("alertTitle.saveFailed")}>
            {error}
          </Alert>
        )}

        {liveExceptions.length === 0 ? (
          <EmptyState
            illustration="availability-exceptions"
            heading={t("availabilityV2.exceptions.empty")}
            description={t("availabilityV2.exceptions.emptyDescription")}
            headingLevel={3}
          />
        ) : (
          <RuleList rules={liveExceptions} serviceDate={scope.serviceDate ?? scope.today}>
            {(ex) => {
              const summary = summaryByRule.get(ex.id);
              const isRange = ex.kind === "closed" && ex.endsOn > ex.startsOn;
              const kindLabel =
                ex.kind === "closed"
                  ? t("availabilityV2.exceptions.kindClosed")
                  : ex.kind === "different_hours"
                    ? t("availabilityV2.exceptions.kindDifferentHours")
                    : t("availabilityV2.exceptions.kindUseSchedule");
              return (
                <li className={styles.card}>
                  <div className={styles.cardMeta}>
                    <div className={styles.tagRow}>
                      <Text variant="body">{ruleDates(ex, format, t)}</Text>
                      <Tag>{kindLabel}</Tag>
                      {ex.kind === "different_hours" && isMetadataOnlyException(ex) && (
                        <Tag>{t("availabilityV2.exceptions.inheritsHours")}</Tag>
                      )}
                      {ex.source === "tonight" && (
                        <Tag>{t("availabilityV2.blocks.tonightTag")}</Tag>
                      )}
                    </div>
                    {ex.guestMessage && (
                      <Text variant="caption" color="secondary">
                        {ex.guestMessage}
                      </Text>
                    )}
                  </div>
                  <div className={styles.rowActions}>
                    {summary && summary.unreachable > 0 && (
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => setCallListRuleId(ex.id)}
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
                          onClick={() => void handleRetryRefunds(ex.id)}
                        >
                          {t("availabilityV2.common.retryRefunds")}
                        </Button>
                      )}
                    {scope.isManager && (
                      <>
                        <Button variant="secondary" size="sm" onClick={() => openEdit(ex)}>
                          {t("availabilityV2.exceptions.edit")}
                        </Button>
                        {isRange && (
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => {
                              clearError();
                              setReopening({
                                exception: ex,
                                mode: "single",
                                singleDate: ex.startsOn,
                                tellCancelled: true,
                              });
                            }}
                          >
                            {t("availabilityV2.exceptions.reopenOneDate")}
                          </Button>
                        )}
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => {
                            clearError();
                            setReopening({
                              exception: ex,
                              mode: "all",
                              singleDate: "",
                              tellCancelled: true,
                            });
                          }}
                        >
                          {t("availabilityV2.exceptions.reopen")}
                        </Button>
                      </>
                    )}
                  </div>
                </li>
              );
            }}
          </RuleList>
        )}

        {scope.state && (
          <UpcomingHolidays
            venueId={scope.venueId}
            state={scope.state}
            today={scope.today}
            isManager={scope.isManager}
            onOpenDay={(date) => void navigate(availabilityPath({ view: "calendar", date }))}
            onClose={(rows, _title, request) => closeDates(rows, request)}
            onSpecialHours={(row, request) => {
              openNew({ kind: "different_hours", startsOn: row.date, endsOn: row.date }, request);
            }}
            onReopen={(ruleId, then) => {
              const match = liveExceptions.find((e) => e.id === ruleId);
              // The holiday's step waits for the reopen: it runs only if that is saved.
              if (match) {
                clearError();
                setReopening({
                  exception: match,
                  mode: "all",
                  singleDate: "",
                  tellCancelled: true,
                  onDone: then,
                });
              } else {
                void configQuery.refetch();
                scope.refresh();
                toast({ title: t("alertTitle.reopenFailed"), variant: "error" });
              }
            }}
            onEditHours={(date) => {
              const matches = liveExceptions.filter(
                (e) =>
                  e.kind === "different_hours" &&
                  e.startsOn <= date &&
                  (e.endsOn ?? e.startsOn) >= date
              );
              const spanDays = (e: DateException) =>
                (Date.parse(e.endsOn ?? e.startsOn) - Date.parse(e.startsOn)) / 86_400_000;
              const match = matches.sort((a, b) => {
                const diff = spanDays(a) - spanDays(b);
                return diff !== 0 ? diff : b.startsOn.localeCompare(a.startsOn);
              })[0];
              if (match) openEdit(match);
            }}
          />
        )}

        {draft && (
          <Drawer
            open
            onClose={closeDrawer}
            hasUnsavedChanges={hasUnsavedChanges && !savingNow}
            title={t("availabilityV2.exceptions.add")}
            footer={
              <div className={styles.drawerFooter}>
                <Button
                  variant="secondary"
                  aria-disabled={savingNow}
                  onClick={() => {
                    if (savingNow) return;
                    if (impact) {
                      setImpact(null);
                      setAlongside(undefined);
                      setChoices({});
                      setTellGivenBack(false);
                    } else closeDrawer();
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
                      previewImpact.isPending ||
                      createClosure.isPending ||
                      (draft.kind === "use_schedule" && !draft.scheduleId) ||
                      (draft.kind === "different_hours" &&
                        ((services.length === 0 && !inheritsHours(draft, v2.config)) ||
                          services.some(
                            (s) =>
                              editedHoursOf(s.times) === null ||
                              getServiceRulesDraftError(s.partyRange, s.durationRules) !== null
                          )))
                    }
                    onClick={() => void handleReviewOrSave()}
                  >
                    {t("availabilityV2.exceptions.save")}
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
                      ? t("availabilityV2.exceptions.conflictTitle")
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
                    {conflictWith && (
                      <div className={styles.rowActions}>
                        {/* An edit already replaces one row; reopening a second is its own question. */}
                        {!draft.original && (
                          <Button
                            variant="secondary"
                            size="sm"
                            disabled={previewImpact.isPending || createClosure.isPending}
                            onClick={() =>
                              void handleReviewOrSave(buildReplaceExceptionAlongside(conflictWith))
                            }
                          >
                            {t("availabilityV2.exceptions.replaceExisting")}
                          </Button>
                        )}
                        {trimAlongside && (
                          <Button
                            variant="secondary"
                            size="sm"
                            disabled={previewImpact.isPending || createClosure.isPending}
                            onClick={() => void handleReviewOrSave(trimAlongside)}
                          >
                            {t("availabilityV2.exceptions.trimExisting")}
                          </Button>
                        )}
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => {
                            setConflictWith(null);
                            clearError();
                          }}
                        >
                          {t("availabilityV2.exceptions.adjustDates")}
                        </Button>
                      </div>
                    )}
                  </Stack>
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
                        endsOn: draft.openEnded ? null : draft.endsOn || draft.startsOn,
                        fromMinute: null,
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
                    label={t("availabilityV2.exceptions.kindLabel")}
                    value={draft.kind}
                    options={[
                      { value: "closed", label: t("availabilityV2.exceptions.kindClosed") },
                      {
                        value: "different_hours",
                        label: t("availabilityV2.exceptions.kindDifferentHours"),
                      },
                      {
                        value: "use_schedule",
                        label: t("availabilityV2.exceptions.kindUseSchedule"),
                      },
                    ]}
                    onChange={(value) => setDraft({ ...draft, kind: value as DateExceptionKind })}
                  />
                  <div className={styles.formGrid}>
                    <Input
                      label={t("availabilityV2.exceptions.startsOn")}
                      type="date"
                      value={draft.startsOn}
                      onChange={(e) => {
                        const startsOn = e.target.value;
                        const endsOn = draft.endsOn < startsOn ? startsOn : draft.endsOn;
                        setDraft({ ...draft, startsOn, endsOn });
                      }}
                    />
                    {!draft.openEnded && (
                      <Input
                        label={t("availabilityV2.exceptions.endsOn")}
                        type="date"
                        value={draft.endsOn}
                        onChange={(e) => setDraft({ ...draft, endsOn: e.target.value })}
                      />
                    )}
                  </div>
                  {draft.kind === "use_schedule" && (
                    <>
                      <Checkbox
                        label={t("availabilityV2.exceptions.openEnded")}
                        checked={draft.openEnded}
                        onCheckedChange={(openEnded) => setDraft({ ...draft, openEnded })}
                      />
                      <Select
                        label={t("availabilityV2.exceptions.scheduleLabel")}
                        value={draft.scheduleId}
                        options={alternates.map((s) => ({ value: s.id, label: s.name }))}
                        onChange={(scheduleId) => setDraft({ ...draft, scheduleId })}
                      />
                    </>
                  )}
                  {draft.kind === "different_hours" && draft.endsOn === draft.startsOn && (
                    <Input
                      label={t("availabilityV2.exceptions.pacingCap")}
                      inputMode="numeric"
                      value={draft.pacingCap}
                      onChange={(e) => setDraft({ ...draft, pacingCap: e.target.value })}
                    />
                  )}
                  {draft.kind === "different_hours" && services.length === 0 && (
                    <Text variant="caption" color="secondary">
                      {t(
                        inheritsHours(draft, v2.config)
                          ? "availabilityV2.exceptions.staysClosed"
                          : "availabilityV2.exceptions.noServices"
                      )}
                    </Text>
                  )}
                  {draft.kind === "different_hours" && services.length > 0 && (
                    <div
                      ref={servicesRef}
                      role="group"
                      aria-label={t("availabilityV2.serviceRules.exceptionServicesHeading")}
                      tabIndex={-1}
                    >
                      <Stack gap="sm">
                        <Text variant="caption" color="secondary">
                          {t("availabilityV2.serviceRules.exceptionServicesHeading")}
                        </Text>
                        {addsSeating && draft.addedSeating !== undefined && (
                          <Text variant="body">
                            {t("availabilityV2.exceptions.addsSeating", {
                              time: format.formatLocalTime(toClock(draft.addedSeating)),
                            })}
                          </Text>
                        )}
                        {services.map((item, idx) => {
                          const serviceName =
                            v2.config.venueServices.find((vs) => vs.id === item.base.venueServiceId)
                              ?.name ?? item.base.venueServiceId;
                          return (
                            <Stack key={`${item.base.venueServiceId}-${idx}`} gap="xs">
                              <div className={styles.rowActions}>
                                <Text variant="body">{serviceName}</Text>
                                {services.length > 1 && (
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    onClick={() => {
                                      setDraft({
                                        ...draft,
                                        services: services.filter((_, i) => i !== idx),
                                      });
                                      // The pressed button goes with its row.
                                      servicesRef.current?.focus();
                                    }}
                                  >
                                    {t("availability.editor.remove", { name: serviceName })}
                                  </Button>
                                )}
                              </div>
                              <EditedTimesRow
                                times={item.times}
                                onChange={(times) => editService(idx, { times })}
                                idScope={`exc-hours-${item.base.venueServiceId}-${idx}`}
                                date={
                                  draft.endsOn === draft.startsOn && draft.startsOn
                                    ? draft.startsOn
                                    : undefined
                                }
                              />
                              <ServicePartyAndDurationFields
                                idScope={`exc-${item.base.venueServiceId}-${idx}`}
                                partyRange={item.partyRange}
                                onPartyRangeChange={(partyRange) =>
                                  editService(idx, { partyRange })
                                }
                                durationRules={item.durationRules}
                                onDurationRulesChange={(durationRules) =>
                                  editService(idx, { durationRules })
                                }
                              />
                            </Stack>
                          );
                        })}
                      </Stack>
                    </div>
                  )}
                  <Input
                    label={t("availabilityV2.exceptions.guestMessage")}
                    value={draft.guestMessage}
                    onChange={(e) => setDraft({ ...draft, guestMessage: e.target.value })}
                  />
                  <Input
                    label={t("availabilityV2.exceptions.staffNote")}
                    value={draft.staffNote}
                    onChange={(e) => setDraft({ ...draft, staffNote: e.target.value })}
                  />
                </>
              )}
            </Stack>
          </Drawer>
        )}

        {reopening && (
          <Dialog
            open
            onClose={closeReopen}
            title={
              reopening.mode === "single"
                ? t("availabilityV2.exceptions.reopenOneDate")
                : t("availabilityV2.exceptions.reopen")
            }
            footer={
              <div className={styles.drawerFooter}>
                <Button variant="secondary" aria-disabled={reopeningNow} onClick={closeReopen}>
                  {t("availabilityV2.common.cancel")}
                </Button>
                <Button
                  variant="primary"
                  disabled={reopening.mode === "single" && !reopening.singleDate}
                  aria-disabled={reopeningNow}
                  onClick={() => void handleReopenConfirm()}
                >
                  {t("availabilityV2.common.confirm")}
                </Button>
              </div>
            }
          >
            <Stack gap="md">
              {error && (
                <Alert variant="error" title={t("alertTitle.saveFailed")}>
                  {error}
                </Alert>
              )}
              {reopening.mode === "single" && (
                <Input
                  label={t("availabilityV2.exceptions.reopenDateLabel")}
                  type="date"
                  value={reopening.singleDate}
                  onChange={(e) => setReopening({ ...reopening, singleDate: e.target.value })}
                />
              )}
              <Checkbox
                label={t("availabilityV2.exceptions.tellCancelled")}
                checked={reopening.tellCancelled}
                onCheckedChange={(tellCancelled) => setReopening({ ...reopening, tellCancelled })}
              />
            </Stack>
          </Dialog>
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

AvailabilityExceptionsPage.displayName = "AvailabilityExceptionsPage";
