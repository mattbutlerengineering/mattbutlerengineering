import { useId, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  Input,
  Select,
  Skeleton,
  SkeletonGroup,
  Stack,
  Text,
  useToast,
  ConfirmDialog,
} from "@mattbutlerengineering/rialto";
import { SLOT_ALERT_GUEST_EMAIL_MAX_LENGTH, isValidGuestPhone } from "@mbe/types";
import type { Guest, Reservation, Table, TableCombination, WaitlistEntry } from "@mbe/types";
import { ApiClientError } from "@mbe/api-client";
import { isValidGuestEmail } from "../components/booking-widget/guest-email.js";
import { useVenue } from "../contexts/VenueContext.js";
import {
  useCancelWaitlistEntry,
  useCreateWaitlistEntry,
  useNotifyWaitlistEntry,
  useWaitlist,
} from "../hooks/useWaitlist.js";
import { useTables } from "../hooks/useTables.js";
import { useTableCombinations } from "../hooks/useTableCombinations.js";
import { useSeatWaitlistEntry } from "../hooks/useSeatWaitlistEntry.js";
import { useNow } from "../hooks/useNow.js";
import { usePausedTableIds } from "../hooks/usePausedTableIds.js";
import { useLiveAvailability } from "../hooks/useLiveAvailability.js";
import { useStaffTonight } from "../hooks/useStaffTonight.js";
import { useViewport } from "../hooks/useViewport.js";
import { useIsManager } from "../hooks/useIsManager.js";
import { WaitlistClosedNotice } from "../components/waitlist/WaitlistClosedNotice.js";
import { isTonightOnlyWaitlistClosure, waitlistClosingRule } from "../utils/tonight-blocks.js";
import { isOtherPartySizeInvalid, parseOtherPartySize } from "../utils/party-size.js";
import { PageBody } from "../components/PageBody";
import { PageHeader } from "../components/PageHeader";
import { ErrorRetryBanner } from "../components/ErrorRetryBanner";
import { LiveStatus } from "../components/LiveStatus.js";
import { GuestLookup } from "../components/crm/GuestLookup.js";
import { GuestHistoryStrip } from "../components/crm/GuestHistoryStrip.js";
import { pickAnnouncement } from "../components/crm/guest-lookup-rows.js";
import { applyClear, applyPick, type PrefillSnapshot } from "../components/crm/guest-prefill.js";
import { useStatusMessage } from "../hooks/useStatusMessage.js";
import { useFocusAfter } from "../hooks/useFocusAfter.js";
import { describeApiError, describeBookingError } from "../lib/describe-api-error.js";
import { placesThatFit, type SeatingPlace } from "../utils/seating.js";
import { classifySmsFailure } from "../components/host-stand/useTextGuest.js";
import { ChipBeside } from "../resource-identity/ChipBeside.js";
import { identityOf } from "../resource-identity/registry.js";
import styles from "./WaitlistPage.module.css";

const PARTY_SIZE_OPTIONS = [1, 2, 3, 4, 5, 6, 7, 8];
const NO_TABLES: Table[] = [];
const NO_COMBINATIONS: TableCombination[] = [];

/** The recognised guest plus what the phone field held before prefill, so Clear can restore it. */
interface RecognisedGuest {
  guest: Guest;
  snapshot: PrefillSnapshot;
}

/** What a failed action shows: the surface title (what did not happen), the sentence, the raw line behind "Show details". */
interface ActionFailure {
  title?: string;
  detail: string;
  raw?: string;
}

function actionFailure(title: string, err: unknown, describe = describeApiError): ActionFailure {
  const description = describe(err);
  return { title, detail: description.detail, raw: description.raw };
}

/* ── Loading skeleton ────────────────────────────── */

function WaitlistLoadingSkeleton() {
  const { t } = useTranslation();
  return (
    <>
      <PageHeader title={t("waitlist.title")} description={t("waitlist.description")} />
      <PageBody>
        <SkeletonGroup>
          <Skeleton variant="card" width="100%" height={100} />
          <Skeleton variant="card" width="100%" height={100} />
        </SkeletonGroup>
      </PageBody>
    </>
  );
}

/* ── Wait time formatter ─────────────────────────── */

function formatWait(minutes: number | null, t: TFunction): string {
  return minutes === null ? t("waitlist.row.waitUnavailable") : t("waitlist.row.wait", { minutes });
}

/* ── Add-to-waitlist form ────────────────────────────── */

interface WaitlistFormData {
  guestName: string;
  guestPhone: string;
  guestEmail: string;
}

function AddToWaitlistForm({
  venueId,
  onAdded,
  announce,
}: {
  venueId: string;
  onAdded: (entry: WaitlistEntry) => void;
  /** The page's polite region: pick and Clear are spoken there, like every other outcome. */
  announce: (text: string) => void;
}) {
  const { t } = useTranslation();
  const { mutateAsync: createEntry, isPending } = useCreateWaitlistEntry();
  const [partySize, setPartySize] = useState(2);
  const [otherPartySize, setOtherPartySize] = useState("");
  const [submitFailure, setSubmitFailure] = useState<ActionFailure | null>(null);
  // Recognition only prefills: the payload never carries the guest's id (SC9).
  const [recognised, setRecognised] = useState<RecognisedGuest | null>(null);
  const submittingRef = useRef(false);

  const {
    register,
    handleSubmit,
    reset,
    getValues,
    setValue,
    setFocus,
    watch,
    formState: { errors },
  } = useForm<WaitlistFormData>({
    defaultValues: { guestName: "", guestPhone: "", guestEmail: "" },
  });
  const guestName = watch("guestName");

  const handlePick = (guest: Guest) => {
    setValue("guestName", guest.name);
    const { next, snapshot } = applyPick(
      { guestPhone: getValues("guestPhone"), guestEmail: getValues("guestEmail") },
      { email: guest.email, phone: guest.phone }
    );
    setValue("guestPhone", next.guestPhone);
    setValue("guestEmail", next.guestEmail);
    setRecognised({ guest, snapshot });
    announce(pickAnnouncement("recognised", guest, t));
  };

  const handleClear = () => {
    if (!recognised) return;
    const restored = applyClear(
      { guestPhone: getValues("guestPhone"), guestEmail: getValues("guestEmail") },
      recognised.snapshot
    );
    setValue("guestPhone", restored.guestPhone);
    setValue("guestEmail", restored.guestEmail);
    setRecognised(null);
    // The typed name stays; selecting it makes "type a different name" a single keystroke.
    setFocus("guestName", { shouldSelect: true });
    announce(t("waitlist.form.guestCleared"));
  };

  const onSubmit = async (data: WaitlistFormData) => {
    if (submittingRef.current) return;
    submittingRef.current = true;
    setSubmitFailure(null);
    const trimmedEmail = data.guestEmail.trim();
    try {
      const entry = await createEntry({
        venueId,
        partySize,
        guestName: data.guestName.trim(),
        guestPhone: data.guestPhone.trim(),
        ...(trimmedEmail ? { guestEmail: trimmedEmail } : {}),
      });
      reset();
      setPartySize(2);
      setOtherPartySize("");
      setRecognised(null);
      onAdded(entry);
    } catch (err) {
      setSubmitFailure(actionFailure(t("waitlist.form.notAdded"), err));
    } finally {
      submittingRef.current = false;
    }
  };

  const otherSizeInvalid = isOtherPartySizeInvalid(otherPartySize);
  const validationMessage =
    errors.guestName?.message ?? errors.guestPhone?.message ?? errors.guestEmail?.message;

  return (
    <Card>
      <form noValidate onSubmit={handleSubmit(onSubmit)}>
        <Stack gap="md">
          <Text variant="label" color="secondary">
            {t("waitlist.form.heading")}
          </Text>

          {validationMessage && (
            <Alert variant="error" title={t("alertTitle.formCheck")}>
              {validationMessage}
            </Alert>
          )}
          {submitFailure && (
            <ErrorRetryBanner
              title={submitFailure.title}
              error={submitFailure.detail}
              details={submitFailure.raw}
            />
          )}

          <div className={styles.fieldRow}>
            <GuestLookup
              venueId={venueId}
              label={t("waitlist.form.guestName")}
              hint={t("waitlist.form.nameHint")}
              placeholder={t("waitlist.form.namePlaceholder")}
              query={guestName}
              picked={recognised?.guest ?? null}
              onPick={handlePick}
              onClear={handleClear}
              announce={announce}
              disabled={isPending}
              data-testid="waitlist-guest-name"
              {...register("guestName", { required: t("waitlist.form.nameRequired") })}
            />
            <Input
              label={t("waitlist.form.guestPhone")}
              type="tel"
              placeholder={t("waitlist.form.phonePlaceholder")}
              disabled={isPending}
              {...register("guestPhone", {
                required: t("waitlist.form.phoneRequired"),
                validate: (value) => isValidGuestPhone(value) || t("waitlist.form.phoneInvalid"),
              })}
            />
            <Input
              label={t("waitlist.form.guestEmail")}
              type="email"
              placeholder={t("waitlist.form.emailPlaceholder")}
              hint={t("waitlist.form.emailHint")}
              maxLength={SLOT_ALERT_GUEST_EMAIL_MAX_LENGTH}
              disabled={isPending}
              {...register("guestEmail", {
                validate: (value) => {
                  const trimmed = value.trim();
                  return !trimmed || isValidGuestEmail(trimmed) || t("waitlist.form.emailInvalid");
                },
              })}
            />
          </div>
          {recognised && (
            <GuestHistoryStrip guest={recognised.guest} mode="recognised" onClear={handleClear} />
          )}

          <div>
            <Text variant="label" color="secondary" className={styles.fieldLabel}>
              {t("waitlist.form.partySize")}
            </Text>
            <div className={styles.partySizeRow}>
              {PARTY_SIZE_OPTIONS.map((size) => (
                <Button
                  key={size}
                  variant={partySize === size ? "primary" : "secondary"}
                  size="sm"
                  type="button"
                  onClick={() => {
                    setOtherPartySize("");
                    setPartySize(size);
                  }}
                  disabled={isPending}
                  aria-pressed={partySize === size && otherPartySize === ""}
                >
                  {size}
                </Button>
              ))}
              <Input
                type="number"
                min={1}
                inputMode="numeric"
                aria-label={t("waitlist.form.partySizeOther")}
                placeholder={t("waitlist.form.partySizeOther")}
                value={otherPartySize}
                onChange={(e) => {
                  const raw = e.target.value;
                  setOtherPartySize(raw);
                  if (raw === "") setPartySize(2);
                  else {
                    const parsed = parseOtherPartySize(raw);
                    if (parsed !== null) setPartySize(parsed);
                  }
                }}
                disabled={isPending}
                className={styles.partySizeOther}
              />
            </div>
          </div>

          <Button
            variant="primary"
            type="submit"
            isLoading={isPending}
            disabled={otherSizeInvalid}
            loadingText={t("waitlist.form.adding")}
            className={styles.submit}
          >
            {t("waitlist.form.submit")}
          </Button>
        </Stack>
      </form>
    </Card>
  );
}

/* ── Table selection for seating ─────────────────────── */

/* ── Waitlist row ─────────────────────────────────── */

function WaitlistRow({
  entry,
  tables,
  combinations,
  pausedTableIds,
  venueId,
  onNotified,
  onAlreadyNotified,
  onGone,
  onCancelled,
  onSeated,
}: {
  entry: WaitlistEntry;
  /** Undefined until the tables have loaded. */
  tables: Table[] | undefined;
  /** Tables the venue lets staff join for one party. */
  combinations: TableCombination[];
  /** Never preselected, still there to pick (#14413). */
  pausedTableIds: ReadonlySet<string>;
  venueId: string;
  onNotified: (entry: WaitlistEntry) => void;
  onAlreadyNotified: (entry: WaitlistEntry) => void;
  onGone: (entry: WaitlistEntry) => void;
  onCancelled: (entry: WaitlistEntry) => void;
  onSeated: (entry: WaitlistEntry, reservation: Reservation, tableName: string) => void;
}) {
  const { t } = useTranslation();
  const { mutateAsync: notify, isPending: isNotifying } = useNotifyWaitlistEntry();
  const { mutateAsync: cancelEntry, isPending: isCancelling } = useCancelWaitlistEntry();
  const { seat: seatEntry } = useSeatWaitlistEntry();
  const [failure, setFailure] = useState<ActionFailure | null>(null);
  const [isSeating, setIsSeating] = useState(false);
  const [confirmingRemoval, setConfirmingRemoval] = useState(false);

  const places = placesThatFit(tables ?? NO_TABLES, combinations, entry.partySize);
  const isPaused = (place: SeatingPlace) => place.tableIds.some((id) => pausedTableIds.has(id));
  const suggestedPlaceId = places.find((place) => !isPaused(place))?.id ?? "";
  const allPaused = places.length > 0 && !suggestedPlaceId;
  const [placeId, setPlaceId] = useState(suggestedPlaceId);
  const [isHostPick, setIsHostPick] = useState(false);

  // useTables resolves asynchronously and independently of useWaitlist, so a
  // row typically mounts before table data arrives. Auto-select the first
  // eligible table once it shows up, but never clobber a table the staff
  // member already picked themselves. Render-time derivation (React's
  // "adjusting state when a prop changes" pattern) rather than a
  // useEffect+setState sync, which would cause an extra render pass.
  const keepsPlace = places.some(
    (place) => place.id === placeId && (isHostPick || !isPaused(place))
  );
  if (!keepsPlace && placeId !== suggestedPlaceId) {
    setPlaceId(suggestedPlaceId);
    setIsHostPick(false);
  }

  const handleNotify = async () => {
    setFailure(null);
    try {
      const updated = await notify(entry.id);
      onNotified({
        ...entry,
        ...(updated?.notifiedChannel !== undefined
          ? { notifiedChannel: updated.notifiedChannel }
          : {}),
      });
    } catch (err) {
      // A 409 means this tap sent nothing (#12443). "not-waiting": the party was seated,
      // cancelled or expired, so no text went out. Otherwise another host's notify won the race.
      if (err instanceof ApiClientError && err.statusCode === 409) {
        if (err.problemDetails.code === "not-waiting") onGone(entry);
        else onAlreadyNotified(entry);
        return;
      }
      const smsFailure = classifySmsFailure(err);
      if (smsFailure) {
        setFailure({
          title: t("waitlist.row.notNotified"),
          detail: t(smsFailure.key),
          raw: describeApiError(err).raw,
        });
        return;
      }
      setFailure(actionFailure(t("waitlist.row.notNotified"), err));
    }
  };

  const handleRemove = async () => {
    setConfirmingRemoval(false);
    setFailure(null);
    try {
      await cancelEntry(entry.id);
      onCancelled(entry);
    } catch (err) {
      setFailure(actionFailure(t("waitlist.row.notRemoved"), err));
    }
  };

  const handleSeat = async () => {
    const place = places.find(({ id }) => id === placeId);
    if (!place) {
      setFailure({ detail: t("waitlist.row.selectTable") });
      return;
    }
    setFailure(null);
    setIsSeating(true);
    // The server marks the waitlist entry seated in the walk-in's own transaction (#9606), so
    // there is no second call that can fail and leave the party seated yet still waiting.
    const outcome = await seatEntry({
      entryId: entry.id,
      guestName: entry.guestName,
      partySize: entry.partySize,
      tableId: place.tableIds[0],
      combinationId: place.combinationId,
      venueId,
    });
    // A second click while the first request runs sends nothing: leave the button disabled.
    if (outcome.kind === "in-flight") return;
    if (outcome.kind === "seated") {
      onSeated(entry, outcome.reservation, place.name);
      return;
    }
    if (outcome.kind === "already-seated") {
      setFailure({ detail: t("waitlist.row.alreadySeated", { name: entry.guestName }) });
    } else {
      setFailure(actionFailure(t("waitlist.row.notSeated"), outcome.error, describeBookingError));
    }
    setIsSeating(false);
  };

  return (
    // tabIndex={-1}: the card is a useFocusAfter target (rule (d) — the row that changed, or the next one).
    <Card
      tabIndex={-1}
      data-testid={`waitlist-entry-${entry.id}`}
      identity={identityOf("waitlist").slot}
    >
      <div className={styles.row}>
        {/* A called party keeps the place it had, while those still waiting are renumbered from 1. */}
        {entry.status === "waiting" && (
          <Badge variant="neutral" size="sm">
            #{entry.position}
          </Badge>
        )}
        <div className={styles.details}>
          <ChipBeside resource="waitlist">
            <Text variant="body" color="primary">
              {entry.guestName}
            </Text>
          </ChipBeside>
          <Text variant="caption" color="secondary">
            {t("waitlist.row.party", { size: entry.partySize })}
          </Text>
          {failure && (
            <ErrorRetryBanner title={failure.title} error={failure.detail} details={failure.raw} />
          )}
        </div>
        {entry.status === "waiting" && (
          <Text variant="caption" color="secondary">
            {formatWait(entry.estimatedWaitMinutes, t)}
          </Text>
        )}
        {entry.notifiedAt && (
          <Badge variant="success" size="sm">
            {entry.notifiedChannel === "email"
              ? t("waitlist.row.emailed")
              : t("waitlist.row.notified")}
          </Badge>
        )}
        <div className={styles.actions}>
          {places.length > 0 ? (
            <Select
              label={t("waitlist.row.table")}
              value={placeId}
              onChange={(id) => {
                setPlaceId(id);
                setIsHostPick(true);
              }}
              disabled={isSeating}
              options={places.map(({ id, name, seats }) => ({
                value: id,
                label: t("waitlist.row.tableOption", { name, capacity: seats }),
              }))}
            />
          ) : (
            tables && (
              <Text variant="caption" color="secondary">
                {t("waitlist.row.noTables")}
              </Text>
            )
          )}
          {allPaused && !placeId && (
            <Text variant="caption" color="secondary">
              {t("waitlist.row.allPaused")}
            </Text>
          )}
          <Button
            variant="primary"
            size="sm"
            onClick={handleSeat}
            isLoading={isSeating}
            loadingText={t("waitlist.row.seating")}
            disabled={!placeId}
          >
            {t("waitlist.row.seat")}
          </Button>
          {!entry.notifiedAt && (
            <Button
              variant="secondary"
              size="sm"
              onClick={handleNotify}
              isLoading={isNotifying}
              loadingText={t("waitlist.row.notifying")}
            >
              {t("waitlist.row.notify")}
            </Button>
          )}
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setConfirmingRemoval(true)}
            isLoading={isCancelling}
            loadingText={t("waitlist.row.removing")}
          >
            {t("waitlist.row.remove")}
          </Button>
        </div>
      </div>
      <ConfirmDialog
        open={confirmingRemoval}
        variant="destructive"
        title={t("waitlist.row.removeConfirm.title", { name: entry.guestName })}
        description={t("waitlist.row.removeConfirm.description", { size: entry.partySize })}
        confirmLabel={t("waitlist.row.remove")}
        cancelLabel={t("waitlist.row.removeConfirm.keep")}
        onCancel={() => setConfirmingRemoval(false)}
        onConfirm={handleRemove}
      />
    </Card>
  );
}

/* ── Main component ─────────────────────────────────── */

export function WaitlistPage() {
  const { t } = useTranslation();
  const { selectedVenueId } = useVenue();
  const navigate = useNavigate();
  const { toast } = useToast();
  const { status, announce } = useStatusMessage();
  const { focusAfter } = useFocusAfter();
  /** A phone keeps the add form closed until asked, so the queue is what a host sees first. */
  const onPhone = useViewport() === "phone";
  const [addOpen, setAddOpen] = useState(false);
  const addFormId = useId();
  const toggleAddForm = () => {
    setAddOpen(!addOpen);
    if (!addOpen) focusAfter({ kind: "testId", testId: "waitlist-guest-name" });
  };
  const {
    data: entries,
    isLoading,
    error: queryError,
    refetch,
  } = useWaitlist({ venueId: selectedVenueId ?? "" });
  // `enabled` is load-bearing here, not belt-and-braces: GET /api/v1/tables is
  // venue-scoped (#4873), so `requireVenueAccess` resolves the venue to check
  // membership against from `?venueId`. Firing with the empty placeholder
  // before the venue list resolves is a guaranteed 403 for any non-admin
  // operator, not an empty result.
  const {
    data: tables,
    error: tablesError,
    refetch: refetchTables,
  } = useTables({
    venueId: selectedVenueId ?? undefined,
    enabled: !!selectedVenueId,
  });

  // A failed read only hides the joins; the tables still seat everyone else.
  const { data: combinations = NO_COMBINATIONS } = useTableCombinations({
    venueId: selectedVenueId,
  });

  const tonight = useStaffTonight(selectedVenueId);
  useLiveAvailability();
  const pausedTableIds = usePausedTableIds(tonight, tables ?? NO_TABLES, useNow());
  const isManager = useIsManager();
  const closingBlock = tonight.serviceDate
    ? waitlistClosingRule(tonight.blocks, tonight.serviceDate)
    : null;

  const loadFailure = queryError ? describeApiError(queryError) : null;
  const tablesFailure = tablesError ? describeApiError(tablesError) : null;
  const displayEntries = [...(entries ?? [])].sort((a, b) => a.position - b.position);

  /**
   * ux.md rule (d) once a row has left the list: the next entry's card; when it was the last one
   * waiting, the "No one waiting" block (focused once it renders); otherwise the page heading.
   */
  const focusAfterRemoval = (removed: WaitlistEntry) => {
    const index = displayEntries.findIndex((e) => e.id === removed.id);
    const next = displayEntries[index + 1];
    if (next) {
      focusAfter({ kind: "testId", testId: `waitlist-entry-${next.id}` });
    } else if (displayEntries.length <= 1) {
      focusAfter({ kind: "testId", testId: "waitlist-empty" });
    } else {
      focusAfter({ kind: "pageHeading" });
    }
  };

  const handleAdded = (entry: WaitlistEntry) => {
    announce(t("waitlist.announce.added", { name: entry.guestName, size: entry.partySize }));
    // The one deliberate exception to the opener rule: the Host adding one walk-up is adding the next.
    focusAfter({ kind: "testId", testId: "waitlist-guest-name" });
  };

  const handleNotified = (entry: WaitlistEntry) => {
    announce(
      entry.notifiedChannel === "email"
        ? t("waitlist.announce.notifiedEmail", { name: entry.guestName })
        : t("waitlist.announce.notified", { name: entry.guestName })
    );
    // The row stays (the service lists called parties too); only its Notify button goes.
    focusAfter({ kind: "testId", testId: `waitlist-entry-${entry.id}` });
  };

  const handleAlreadyNotified = (entry: WaitlistEntry) => {
    // A failed mutation invalidates nothing, so ask for the list that shows this row as called.
    void refetch();
    handleNotified(entry);
  };

  const handleGone = (entry: WaitlistEntry) => {
    const sentence = t("hostStand.text.announce.gone", { name: entry.guestName });
    announce(sentence);
    toast({ variant: "default", title: sentence });
    // A failed mutation invalidates nothing, so ask for the list that no longer has this row.
    void refetch();
    focusAfterRemoval(entry);
  };

  const handleCancelled = (entry: WaitlistEntry) => {
    announce(t("waitlist.announce.removed", { name: entry.guestName }));
    focusAfterRemoval(entry);
  };

  const handleSeated = (entry: WaitlistEntry, reservation: Reservation, tableName: string) => {
    const sentence = t("waitlist.announce.seated", { name: entry.guestName, table: tableName });
    announce(sentence);
    toast({
      variant: "success",
      title: sentence,
      action: {
        label: t("waitlist.announce.viewOnTimeline"),
        onClick: () => navigate(`/timeline?date=${reservation.date}&selected=${reservation.id}`),
      },
    });
    focusAfterRemoval(entry);
  };

  if (isLoading && displayEntries.length === 0) {
    return <WaitlistLoadingSkeleton />;
  }

  return (
    <>
      <PageHeader
        title={t("waitlist.title")}
        description={t("waitlist.description")}
        asideBesideTitle
        aside={
          onPhone && selectedVenueId && !tonight.waitlistClosed ? (
            <Button
              variant="secondary"
              aria-expanded={addOpen}
              aria-controls={addFormId}
              onClick={toggleAddForm}
            >
              {t("waitlist.empty.add")}
            </Button>
          ) : undefined
        }
      />
      <LiveStatus status={status} />

      <PageBody data-testid="primary-content">
        {loadFailure && (
          <ErrorRetryBanner
            title={t("waitlist.loadFailed")}
            error={loadFailure.detail}
            details={loadFailure.raw}
            onRetry={refetch}
          />
        )}

        {tablesFailure && (
          <ErrorRetryBanner
            title={t("alertTitle.tablesLoadFailed")}
            error={tablesFailure.detail}
            details={tablesFailure.raw}
            onRetry={() => void refetchTables()}
          />
        )}

        {selectedVenueId && (
          <div
            id={addFormId}
            hidden={onPhone && !addOpen && !tonight.waitlistClosed}
            // Turning a phone upright keeps a form that is in use.
            onFocus={() => setAddOpen(true)}
          >
            {tonight.waitlistClosed ? (
              <WaitlistClosedNotice
                venueId={selectedVenueId}
                note={closingBlock?.staffNote?.trim() || null}
                block={closingBlock}
                canReopen={
                  isManager && !!closingBlock && isTonightOnlyWaitlistClosure(closingBlock)
                }
                manageInAvailability={
                  isManager && !!closingBlock && !isTonightOnlyWaitlistClosure(closingBlock)
                }
              />
            ) : (
              <AddToWaitlistForm
                // A draft never crosses venues.
                key={selectedVenueId}
                venueId={selectedVenueId}
                onAdded={handleAdded}
                announce={announce}
              />
            )}
          </div>
        )}

        {!isLoading && !loadFailure && displayEntries.length === 0 && (
          // tabIndex={-1}: the focus target after the last entry is seated or removed (rule (d)).
          <div tabIndex={-1} data-testid="waitlist-empty">
            <EmptyState
              heading={t("waitlist.empty.heading")}
              description={t("waitlist.empty.description")}
            />
          </div>
        )}

        {displayEntries.length > 0 && (
          <div className={styles.cards}>
            {displayEntries.map((entry) => (
              <WaitlistRow
                key={entry.id}
                entry={entry}
                tables={tables}
                combinations={combinations}
                pausedTableIds={pausedTableIds}
                venueId={selectedVenueId ?? ""}
                onNotified={handleNotified}
                onAlreadyNotified={handleAlreadyNotified}
                onGone={handleGone}
                onCancelled={handleCancelled}
                onSeated={handleSeated}
              />
            ))}
          </div>
        )}
      </PageBody>
    </>
  );
}
