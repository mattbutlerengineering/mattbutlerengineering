import { useEffect, useState } from "react";
import { useSearchParams } from "react-router";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import {
  Alert,
  Button,
  Card,
  Dialog,
  Input,
  Skeleton,
  SkeletonGroup,
  Stack,
  Stat,
  Tabs,
  Text,
} from "@mattbutlerengineering/rialto";
import { ErrorRetryBanner } from "../components/ErrorRetryBanner";
import { describeApiError } from "../lib/describe-api-error.js";
import {
  AddGuestFormSchema,
  sameGuestName,
  type AddGuestFormValues,
  type Guest,
  type GuestSegment,
} from "@mbe/types";
import { useVenue } from "../contexts/VenueContext.js";
import { PageHeader } from "../components/PageHeader";
import { NoVenueState } from "../components/NoVenueState";
import { useGuestDirectory, type UseGuestDirectoryResult } from "../hooks/useGuestDirectory.js";
import { useReservations } from "../hooks/useReservations.js";
import { useRecoveryCases } from "../hooks/useRecoveryCases.js";
import { useFormState } from "../hooks/use-form-state.js";
import { GuestTable } from "../components/crm/GuestTable.js";
import { GuestDrawer } from "../components/crm/GuestDrawer.js";
import { RECENT_VISITS_LIMIT } from "../components/crm/recent-visits.js";
import { GuestExportButton } from "../components/crm/GuestExportButton.js";
import { RegularsClubPanel } from "../components/crm/RegularsClubPanel.js";
import { RecoveryInbox } from "../components/recovery/RecoveryInbox.js";
import { isWaiting } from "../components/recovery/evidence-words.js";
import { GuestNotes } from "../components/recovery/GuestNotes.js";
import { SearchOrchestrator } from "../components/crm/SearchOrchestrator.js";
import styles from "./GuestsPage.module.css";

/* ── Constants ─────────────────────────────── */

const SEGMENT_ACCENT_COLORS = [
  "var(--rialto-accent)",
  "var(--rialto-success)",
  "var(--rialto-warning)",
  "var(--rialto-text-secondary)",
  "var(--rialto-error)",
  "var(--rialto-accent)",
] as const;

/* ── Schema ─────────────────────────────────── */

// One create-guest contract: the form schema lives in @mbe/types beside the
// find-or-create body schema, so client and server reject the same input.
const ADD_GUEST_INITIAL: AddGuestFormValues = { name: "", email: "", phone: "", notes: "" };

/* ── Loading skeleton ───────────────────────── */

function GuestsLoadingSkeleton() {
  return (
    <SkeletonGroup>
      <div className={styles.segmentsGrid}>
        {Array.from({ length: 4 }, (_, i) => (
          <Skeleton key={i} variant="card" width="100%" height={80} />
        ))}
      </div>
      <Skeleton variant="card" width="100%" height={300} />
    </SkeletonGroup>
  );
}

/** Server-owned segment names; an unknown one renders as the server sent it. */
const SEGMENT_KEYS = {
  "All Guests": "guests.segments.all",
  VIP: "guests.segments.vip",
  Recent: "guests.segments.recent",
  "At Risk": "guests.segments.atRisk",
  Lapsed: "guests.segments.lapsed",
  New: "guests.segments.new",
} as const;

function segmentName(name: string, t: TFunction): string {
  return name in SEGMENT_KEYS ? t(SEGMENT_KEYS[name as keyof typeof SEGMENT_KEYS]) : name;
}

/* ── Add Guest Dialog ──────────────────────── */

interface AddGuestDialogProps {
  open: boolean;
  /** The guest who already has the typed email or phone: nothing was saved. */
  contactOwner: Guest | null;
  onOpenProfile: (guest: Guest) => void;
  onClose: () => void;
  onSubmit: (data: AddGuestFormValues) => Promise<void>;
}

function AddGuestDialog({
  open,
  contactOwner,
  onOpenProfile,
  onClose,
  onSubmit,
}: AddGuestDialogProps) {
  const { t } = useTranslation();
  const { fields, setField, isPending, error, fieldErrors, reset, handleSubmit } = useFormState(
    ADD_GUEST_INITIAL,
    onSubmit,
    AddGuestFormSchema
  );

  const handleClose = () => {
    if (isPending) return;
    reset();
    onClose();
  };

  return (
    <Dialog
      open={open}
      onClose={handleClose}
      title={t("guests.addDialog.title")}
      footer={
        <Stack direction="row" gap="sm" justify="end">
          <Button variant="ghost" onClick={handleClose} disabled={isPending}>
            {t("guests.addDialog.cancel")}
          </Button>
          <Button
            variant="primary"
            onClick={handleSubmit}
            disabled={isPending || fields.name.trim().length === 0}
          >
            {isPending ? t("guests.addDialog.adding") : t("guests.addDialog.submit")}
          </Button>
        </Stack>
      }
    >
      <Stack gap="md">
        {error && (
          <Alert variant="error" title={t("alertTitle.guestAddFailed")}>
            {error}
          </Alert>
        )}
        {contactOwner && (
          <Alert
            variant="error"
            title={t("alertTitle.guestAddFailed")}
            actions={
              <Button variant="secondary" size="sm" onClick={() => onOpenProfile(contactOwner)}>
                {t("guests.alreadyOnFile.openProfile")}
              </Button>
            }
          >
            {t("guests.alreadyOnFile.description", { name: contactOwner.name })}
          </Alert>
        )}
        <Input
          label={t("guests.addDialog.name")}
          type="text"
          placeholder={t("guests.addDialog.namePlaceholder")}
          value={fields.name}
          onChange={(e) => setField("name", e.target.value)}
          error={Boolean(fieldErrors.name)}
          hint={fieldErrors.name}
        />
        <Input
          label={t("guests.addDialog.email")}
          type="email"
          placeholder={t("guests.addDialog.emailPlaceholder")}
          value={fields.email}
          onChange={(e) => setField("email", e.target.value)}
          error={Boolean(fieldErrors.email)}
          hint={fieldErrors.email}
        />
        <Input
          label={t("guests.addDialog.phone")}
          type="tel"
          placeholder={t("guests.addDialog.phonePlaceholder")}
          value={fields.phone}
          onChange={(e) => setField("phone", e.target.value)}
          error={Boolean(fieldErrors.phone)}
          hint={fieldErrors.phone}
        />
        <Input
          label={t("guests.addDialog.notes")}
          type="text"
          placeholder={t("guests.addDialog.notesPlaceholder")}
          value={fields.notes}
          onChange={(e) => setField("notes", e.target.value)}
        />
      </Stack>
    </Dialog>
  );
}

/* ── Main component ─────────────────────────── */

// Allow injecting a fake hook in tests
export interface GuestsPageProps {
  _useGuestDirectory?: (params: { venueId: string | null | undefined }) => UseGuestDirectoryResult;
}

/** Syncs `?guest=<id>` URL intent (e.g. from chat `offer_form`) into directory selection once. */
function GuestIntentSync({ onSelect }: { onSelect: (id: string) => void }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const guestId = searchParams.get("guest")?.trim() || null;
  useEffect(() => {
    if (!guestId) return;
    onSelect(guestId);
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.delete("guest");
        return next;
      },
      { replace: true }
    );
  }, [guestId, onSelect, setSearchParams]);
  return null;
}

export function GuestsPage({ _useGuestDirectory }: GuestsPageProps = {}) {
  const { t } = useTranslation();
  const { selectedVenueId } = useVenue();
  const [searchParams, setSearchParams] = useSearchParams();
  const tab = searchParams.get("tab") === "recovery" ? "recovery" : "guests";
  const { data: recoveryCases } = useRecoveryCases(
    selectedVenueId ? { venueId: selectedVenueId } : undefined
  );
  const waiting = recoveryCases?.filter(isWaiting).length ?? 0;

  const openTab = (id: string) =>
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (id === "recovery") next.set("tab", id);
        else next.delete("tab");
        return next;
      },
      { replace: true }
    );

  const directory = (_useGuestDirectory ?? useGuestDirectory)({
    venueId: selectedVenueId,
  });

  const {
    guests,
    segments,
    isLoading,
    isPlaceholderData,
    error,
    refetch,
    totalCount,
    page,
    totalPages,
    setPage,
    searchQuery,
    setSearchQuery,
    isSearchActive,
    selectedGuest,
    selectedGuestId,
    selectGuest,
    clearSelection,
    addGuest,
    updateGuest,
  } = directory;
  const loadFailure = error ? describeApiError(error) : null;
  // A failed read has no guests to count: "0 of 0" would say the guest isn't in the book (#14699).
  const guestsUnknown = loadFailure !== null && guests.length === 0;

  const [addDialogOpen, setAddDialogOpen] = useState(false);
  /** The guest who already has the typed email or phone, under another name (#14821). */
  const [contactOwner, setContactOwner] = useState<Guest | null>(null);

  const closeAddDialog = () => {
    setContactOwner(null);
    setAddDialogOpen(false);
  };

  const { data: guestReservations = [], isLoading: historyLoading } = useReservations({
    guestId: selectedGuestId ?? undefined,
    venueId: selectedVenueId ?? undefined,
    limit: RECENT_VISITS_LIMIT,
    enabled: !!selectedGuestId,
  });

  const handleAddGuest = async (data: AddGuestFormValues) => {
    if (!selectedVenueId) return;
    setContactOwner(null);
    const name = data.name.trim();
    const saved = await addGuest({
      venueId: selectedVenueId,
      name,
      ...(data.email.trim() ? { email: data.email.trim() } : {}),
      ...(data.phone.trim() ? { phone: data.phone.trim() } : {}),
      ...(data.notes.trim() ? { notes: data.notes.trim() } : {}),
    });
    if (sameGuestName(saved.name, name)) closeAddDialog();
    else setContactOwner(saved);
  };

  if (!selectedVenueId && !isLoading) {
    return (
      <div className={styles.container}>
        <PageHeader title={t("guests.title")} description={t("guests.description")} />
        <NoVenueState message={t("guests.selectVenue")} />
      </div>
    );
  }

  const directoryPanel =
    isLoading && guests.length === 0 ? (
      <GuestsLoadingSkeleton />
    ) : (
      <>
        <SearchOrchestrator
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          onAddGuest={() => setAddDialogOpen(true)}
          guestCount={guests.length}
          totalCount={totalCount}
          isSearchActive={isSearchActive}
          isLoading={isLoading || guestsUnknown}
          isEmpty={!error && guests.length === 0}
        />

        <div data-testid="primary-content">
          {/* Segments Overview */}
          {(segments ?? []).length > 0 && (
            <div className={styles.segmentsGrid}>
              {(segments ?? []).map((segment: GuestSegment, index: number) => (
                <Card
                  key={segment.name}
                  className={styles.segmentCard}
                  style={{
                    borderInlineStartColor:
                      SEGMENT_ACCENT_COLORS[index % SEGMENT_ACCENT_COLORS.length],
                  }}
                >
                  <Stat label={segmentName(segment.name, t)} value={segment.count} />
                </Card>
              ))}
            </div>
          )}

          {loadFailure && (
            <ErrorRetryBanner
              title={t("guests.loadFailed")}
              error={loadFailure.detail}
              details={loadFailure.raw}
              onRetry={refetch}
            />
          )}

          <Text className={styles.srOnly} aria-live="polite" role="status">
            {guestsUnknown ? "" : t("guests.shown", { count: guests.length })}
          </Text>

          {!isLoading && guests.length > 0 && (
            <GuestTable
              guests={guests}
              selectedGuestId={selectedGuestId}
              onRowClick={selectGuest}
              isBusy={isPlaceholderData}
            />
          )}

          {!isSearchActive && (totalPages > 1 || page > 1) && (
            <Stack direction="row" gap="sm" align="center" justify="center">
              <Button
                variant="ghost"
                aria-label={t("guests.pagination.previousAria")}
                disabled={page <= 1}
                onClick={() => setPage(page - 1)}
              >
                {t("guests.pagination.previous")}
              </Button>
              <Text variant="caption" color="secondary">
                {guestsUnknown
                  ? t("guests.pagination.pageOnly", { page })
                  : t("guests.pagination.page", { page, total: totalPages })}
              </Text>
              <Button
                variant="ghost"
                aria-label={t("guests.pagination.nextAria")}
                disabled={page >= totalPages}
                onClick={() => setPage(page + 1)}
              >
                {t("guests.pagination.next")}
              </Button>
            </Stack>
          )}
        </div>
      </>
    );

  return (
    <div className={styles.container}>
      <GuestIntentSync onSelect={selectGuest} />
      <PageHeader
        title={t("guests.title")}
        description={t("guests.description")}
        aside={
          <>
            {selectedVenueId && <GuestExportButton venueId={selectedVenueId} />}
            <Button variant="primary" onClick={() => setAddDialogOpen(true)}>
              {t("guests.addGuest")}
            </Button>
          </>
        }
      />
      <Tabs
        aria-label={t("guests.title")}
        value={tab}
        onTabChange={openTab}
        tabs={[
          { id: "guests", label: t("guests.title"), content: directoryPanel },
          {
            id: "recovery",
            label: waiting > 0 ? t("recovery.tabWaiting", { count: waiting }) : t("recovery.title"),
            content: selectedVenueId && (
              <>
                <RecoveryInbox venueId={selectedVenueId} />
                <GuestNotes key={selectedVenueId} venueId={selectedVenueId} />
              </>
            ),
          },
        ]}
      />
      {/* Hidden, not unmounted, off its tab: a half-typed invite and its error stay (#15369). */}
      <div
        className={styles.regularsClub}
        hidden={tab !== "guests" || (isLoading && guests.length === 0)}
      >
        <RegularsClubPanel key={selectedVenueId} />
      </div>

      <GuestDrawer
        guest={selectedGuest}
        open={selectedGuestId !== null}
        onClose={clearSelection}
        onSave={updateGuest}
        guestReservations={guestReservations}
        isLoadingHistory={historyLoading}
      />

      {addDialogOpen && (
        <AddGuestDialog
          open
          contactOwner={contactOwner}
          onOpenProfile={(guest) => {
            closeAddDialog();
            selectGuest(guest.id);
          }}
          onClose={closeAddDialog}
          onSubmit={handleAddGuest}
        />
      )}
    </div>
  );
}
