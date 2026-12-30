import { useState, useMemo } from "react";
import { useTranslation } from "react-i18next";
import {
  Alert,
  Badge,
  Button,
  Card,
  Divider,
  Input,
  Select,
  Skeleton,
  SkeletonGroup,
  Stack,
  Text,
  Toggle,
  useToast,
} from "@mattbutlerengineering/rialto";
import {
  VENUE_GROUP_OVERFLOW_WINDOW_DEFAULT,
  VENUE_GROUP_OVERFLOW_WINDOW_MAX,
  VENUE_GROUP_OVERFLOW_WINDOW_MIN,
  VenueGroupSettingsSchema,
  type VenueGroup,
  type VenueGroupSettings,
} from "@mbe/types";
import { useVenue } from "../../contexts/VenueContext.js";
import { useUpdateVenue } from "../../hooks/useVenues.js";
import { useVenueTeam } from "../../hooks/useVenueTeam.js";
import {
  useCreateVenueGroup,
  useUpdateVenueGroup,
  useVenueGroups,
} from "../../hooks/useVenueGroups.js";
import { describeApiError } from "../../lib/describe-api-error.js";
import { blocksPage } from "../../lib/blocks-page.js";
import { ErrorRetryBanner } from "../ErrorRetryBanner.js";
import { RefreshFailedBanner } from "../RefreshFailedBanner.js";
import { generateSlug } from "../venue-onboarding/generate-slug.js";
import styles from "./VenueGroupSettingsCard.module.css";

function readGroupSettings(group: VenueGroup | null): VenueGroupSettings {
  const parsed = VenueGroupSettingsSchema.safeParse(group?.settings ?? {});
  if (parsed.success) return parsed.data;
  const raw = group?.settings ?? {};
  const overflowWindow =
    typeof raw.overflowWindowMinutes === "number" &&
    Number.isInteger(raw.overflowWindowMinutes) &&
    raw.overflowWindowMinutes >= VENUE_GROUP_OVERFLOW_WINDOW_MIN &&
    raw.overflowWindowMinutes <= VENUE_GROUP_OVERFLOW_WINDOW_MAX
      ? raw.overflowWindowMinutes
      : VENUE_GROUP_OVERFLOW_WINDOW_DEFAULT;
  return {
    crossVenueOverflowEnabled: raw.crossVenueOverflowEnabled === true,
    overflowWindowMinutes: overflowWindow,
    crossVenueRecognitionEnabled: raw.crossVenueRecognitionEnabled === true,
  };
}

/**
 * Multi-venue group management card (#13698).
 * Single-venue operators without a group see a clean collapsed optional section.
 * Owners can create groups, link/unlink owned venues, and edit settings;
 * managers can edit non-destructive settings; hosts do not see this card.
 */
export function VenueGroupSettingsCard() {
  const { t } = useTranslation();
  const { toast } = useToast();
  const { venues, selectedVenue, selectedVenueId, isMultiVenue } = useVenue();
  const team = useVenueTeam({ venueId: selectedVenueId });
  const isManager = team.data?.viewerRole === "manager";
  const isOwner = team.data?.viewerCanChangeOwners === true;

  const groupsQuery = useVenueGroups({ enabled: Boolean(selectedVenueId && isManager) });
  const createGroupMutation = useCreateVenueGroup();
  const updateGroupMutation = useUpdateVenueGroup();
  const updateVenueMutation = useUpdateVenue();

  // A group no venue is in yet, which the API does not list: its link failed (#14856).
  const [createdGroup, setCreatedGroup] = useState<VenueGroup | null>(null);
  const listedGroups = groupsQuery.data;
  const isCreatedListed = listedGroups?.some((g) => g.id === createdGroup?.id) ?? false;
  const groups = useMemo<VenueGroup[]>(() => {
    const listed = listedGroups ?? [];
    return createdGroup && !isCreatedListed ? [...listed, createdGroup] : listed;
  }, [listedGroups, createdGroup, isCreatedListed]);
  // The picked group and a failed save belong to the venue they were made on, also when a request
  // finishes after a venue switch (#14950).
  const [picked, setPicked] = useState<{ venueId: string; groupId: string } | null>(null);
  const selectedGroupId = picked?.venueId === selectedVenueId ? picked.groupId : null;
  const [isExpanded, setIsExpanded] = useState(false);

  const activeGroup = useMemo<VenueGroup | null>(() => {
    if (selectedGroupId) {
      const chosen = groups.find((g) => g.id === selectedGroupId);
      if (chosen) return chosen;
    }
    if (selectedVenue?.venueGroupId) {
      const linked = groups.find((g) => g.id === selectedVenue.venueGroupId);
      if (linked) return linked;
      if (selectedVenue.venueGroup) return selectedVenue.venueGroup;
    }
    return groups[0] ?? null;
  }, [groups, selectedGroupId, selectedVenue]);

  const [newName, setNewName] = useState("");
  const [newSlug, setNewSlug] = useState("");
  const [slugEdited, setSlugEdited] = useState(false);

  const [draftState, setDraftState] = useState<{
    groupId: string;
    crossVenueOverflowEnabled: boolean;
    overflowWindowInput: string;
    crossVenueRecognitionEnabled: boolean;
  } | null>(null);
  const [failed, setFailed] = useState<{ venueId: string; message: string } | null>(null);
  const formError = failed?.venueId === selectedVenueId ? failed.message : null;
  const [windowErrorState, setWindowErrorState] = useState<{
    groupId: string;
    message: string;
  } | null>(null);
  const [linkingVenueId, setLinkingVenueId] = useState<string | null>(null);

  const baseSettings = readGroupSettings(activeGroup);
  const activeDraft =
    activeGroup && draftState?.groupId === activeGroup.id
      ? draftState
      : {
          groupId: activeGroup?.id ?? "",
          crossVenueOverflowEnabled: baseSettings.crossVenueOverflowEnabled,
          overflowWindowInput: String(baseSettings.overflowWindowMinutes),
          crossVenueRecognitionEnabled: baseSettings.crossVenueRecognitionEnabled,
        };
  const windowError =
    activeGroup && windowErrorState?.groupId === activeGroup.id ? windowErrorState.message : null;

  const updateDraft = (
    patch: Partial<{
      crossVenueOverflowEnabled: boolean;
      overflowWindowInput: string;
      crossVenueRecognitionEnabled: boolean;
    }>
  ) => {
    if (!activeGroup) return;
    setDraftState({
      ...activeDraft,
      groupId: activeGroup.id,
      ...patch,
    });
  };

  if (!selectedVenueId || !isManager) return null;

  if (groupsQuery.isLoading) {
    return (
      <Card title={t("settings.venueGroup.title")} data-testid="venue-group-settings-card">
        <SkeletonGroup>
          <Skeleton variant="card" width="100%" height={90} />
        </SkeletonGroup>
      </Card>
    );
  }

  if (blocksPage(groupsQuery.error, groupsQuery.data)) {
    const failure = describeApiError(groupsQuery.error);
    return (
      <Card title={t("settings.venueGroup.title")} data-testid="venue-group-settings-card">
        <ErrorRetryBanner
          title={t("settings.venueGroup.loadError")}
          error={failure.detail}
          details={failure.raw}
          onRetry={() => void groupsQuery.refetch()}
        />
      </Card>
    );
  }

  const shouldShowCollapsed = !isMultiVenue && !activeGroup && !isExpanded;
  if (shouldShowCollapsed) {
    return (
      <Card title={t("settings.venueGroup.title")} data-testid="venue-group-settings-card">
        <Stack gap="sm">
          <Text variant="caption" color="secondary">
            {t("settings.venueGroup.singleVenueHint")}
          </Text>
          {isOwner && (
            <div className={styles.actionsRow}>
              <Button
                variant="secondary"
                data-testid="venue-group-expand-button"
                onClick={() => setIsExpanded(true)}
              >
                {t("settings.venueGroup.expandButton")}
              </Button>
            </div>
          )}
        </Stack>
      </Card>
    );
  }

  const isBusy =
    createGroupMutation.isPending ||
    updateGroupMutation.isPending ||
    updateVenueMutation.isPending ||
    linkingVenueId !== null;

  const handleNameChange = (value: string) => {
    setNewName(value);
    if (!slugEdited) {
      setNewSlug(generateSlug(value));
    }
  };

  const handleCreateGroup = async () => {
    const trimmedName = newName.trim();
    const trimmedSlug = generateSlug(newSlug || newName);
    if (!trimmedName || !trimmedSlug) {
      setFailed({
        venueId: selectedVenueId,
        message: t("settings.venueGroup.nameSlugRequired"),
      });
      return;
    }
    setFailed(null);
    try {
      const created = await createGroupMutation.mutateAsync({
        name: trimmedName,
        slug: trimmedSlug,
        settings: {
          crossVenueOverflowEnabled: false,
          overflowWindowMinutes: VENUE_GROUP_OVERFLOW_WINDOW_DEFAULT,
          crossVenueRecognitionEnabled: false,
        },
      });
      // The group exists from here on: a failed link must not leave its slug in the form (#14856).
      setCreatedGroup(created);
      setPicked({ venueId: selectedVenueId, groupId: created.id });
      setNewName("");
      setNewSlug("");
      setSlugEdited(false);
      if (selectedVenue && !selectedVenue.venueGroupId) {
        await updateVenueMutation.mutateAsync({
          venueId: selectedVenue.id,
          data: { venueGroupId: created.id },
        });
      }
      toast({ title: t("settings.venueGroup.createdToast"), variant: "success" });
    } catch (err) {
      setFailed({ venueId: selectedVenueId, message: describeApiError(err).detail });
    }
  };

  const handleSaveSettings = async () => {
    if (!activeGroup) return;
    const trimmedWindow = activeDraft.overflowWindowInput.trim();
    const parsedMinutes = Number(trimmedWindow);
    const windowValid =
      trimmedWindow !== "" &&
      Number.isInteger(parsedMinutes) &&
      parsedMinutes >= VENUE_GROUP_OVERFLOW_WINDOW_MIN &&
      parsedMinutes <= VENUE_GROUP_OVERFLOW_WINDOW_MAX;

    if (!windowValid) {
      setWindowErrorState({
        groupId: activeGroup.id,
        message: t("settings.venueGroup.overflowWindowInvalid", {
          min: VENUE_GROUP_OVERFLOW_WINDOW_MIN,
          max: VENUE_GROUP_OVERFLOW_WINDOW_MAX,
        }),
      });
      return;
    }

    setWindowErrorState(null);
    setFailed(null);
    try {
      const mergedSettings = {
        ...(activeGroup.settings ?? {}),
        crossVenueOverflowEnabled: activeDraft.crossVenueOverflowEnabled,
        overflowWindowMinutes: parsedMinutes,
        crossVenueRecognitionEnabled: activeDraft.crossVenueRecognitionEnabled,
      };
      await updateGroupMutation.mutateAsync({
        id: activeGroup.id,
        data: { settings: mergedSettings },
      });
      setDraftState(null);
      toast({ title: t("settings.venueGroup.savedToast"), variant: "success" });
    } catch (err) {
      setFailed({ venueId: selectedVenueId, message: describeApiError(err).detail });
    }
  };

  const handleToggleVenueLink = async (venueId: string, venueName: string, isLinked: boolean) => {
    if (!activeGroup || !isOwner) return;
    setFailed(null);
    setLinkingVenueId(venueId);
    try {
      await updateVenueMutation.mutateAsync({
        venueId,
        data: { venueGroupId: isLinked ? null : activeGroup.id },
      });
      toast({
        title: t(
          isLinked ? "settings.venueGroup.unlinkedToast" : "settings.venueGroup.linkedToast",
          { name: venueName }
        ),
        variant: "success",
      });
    } catch (err) {
      setFailed({ venueId: selectedVenueId, message: describeApiError(err).detail });
    } finally {
      setLinkingVenueId(null);
    }
  };

  const groupOptions = groups.map((g) => ({ value: g.id, label: g.name }));

  return (
    <Card title={t("settings.venueGroup.title")} data-testid="venue-group-settings-card">
      <Stack gap="md">
        <RefreshFailedBanner
          error={groupsQuery.error}
          data={groupsQuery.data}
          onRetry={() => void groupsQuery.refetch()}
        />
        <div className={styles.headerRow}>
          <Text variant="caption" color="secondary">
            {t("settings.venueGroup.description")}
          </Text>
          {!isMultiVenue && !activeGroup && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setIsExpanded(false)}
              disabled={isBusy}
            >
              {t("settings.venueGroup.collapseButton")}
            </Button>
          )}
        </div>

        {formError && (
          <Alert variant="error" title={t("alertTitle.saveFailed")}>
            {formError}
          </Alert>
        )}

        {groups.length > 1 && activeGroup && (
          <Select
            label={t("settings.venueGroup.selectGroupLabel")}
            options={groupOptions}
            value={activeGroup.id}
            onChange={(groupId) => setPicked({ venueId: selectedVenueId, groupId })}
            disabled={isBusy}
          />
        )}

        {activeGroup ? (
          <Stack gap="md">
            <div className={styles.headerRow}>
              <Text variant="body" color="primary">
                {activeGroup.name}
              </Text>
              <Badge variant="accent" data-testid="venue-group-active-badge">
                {t("settings.venueGroup.activeGroupBadge")}
              </Badge>
            </div>

            <div className={styles.toggleBlock}>
              <Toggle
                label={t("settings.venueGroup.overflowLabel")}
                checked={activeDraft.crossVenueOverflowEnabled}
                onCheckedChange={(checked) => updateDraft({ crossVenueOverflowEnabled: checked })}
                disabled={isBusy}
              />
              <Text variant="caption" color="secondary" className={styles.toggleHint}>
                {t("settings.venueGroup.overflowHint")}
              </Text>
            </div>

            <div className={styles.numberWrap}>
              <Input
                type="number"
                label={t("settings.venueGroup.overflowWindowLabel")}
                min={VENUE_GROUP_OVERFLOW_WINDOW_MIN}
                max={VENUE_GROUP_OVERFLOW_WINDOW_MAX}
                step={1}
                value={activeDraft.overflowWindowInput}
                onChange={(e) => {
                  updateDraft({ overflowWindowInput: e.target.value });
                  if (windowError) setWindowErrorState(null);
                }}
                error={Boolean(windowError)}
                hint={
                  windowError ??
                  t("settings.venueGroup.overflowWindowHint", {
                    min: VENUE_GROUP_OVERFLOW_WINDOW_MIN,
                    max: VENUE_GROUP_OVERFLOW_WINDOW_MAX,
                  })
                }
                disabled={isBusy}
              />
            </div>

            <div className={styles.toggleBlock}>
              <Toggle
                label={t("settings.venueGroup.recognitionLabel")}
                checked={activeDraft.crossVenueRecognitionEnabled}
                onCheckedChange={(checked) =>
                  updateDraft({ crossVenueRecognitionEnabled: checked })
                }
                disabled={isBusy}
              />
              <Text variant="caption" color="secondary" className={styles.toggleHint}>
                {t("settings.venueGroup.recognitionHint")}
              </Text>
            </div>

            <div className={styles.actionsRow}>
              <Button
                data-testid="venue-group-save-button"
                onClick={() => void handleSaveSettings()}
                isLoading={updateGroupMutation.isPending}
                disabled={isBusy || (activeGroup.id === createdGroup?.id && !isCreatedListed)}
              >
                {t("settings.venueGroup.saveButton")}
              </Button>
            </div>

            <Divider spacing="compact" />

            <Stack gap="sm">
              <Text variant="label" color="secondary">
                {t("settings.venueGroup.linkedVenuesTitle")}
              </Text>
              <div className={styles.venueList}>
                {venues.map((venue) => {
                  const isLinked = venue.venueGroupId === activeGroup.id;
                  const inOther = Boolean(venue.venueGroupId && !isLinked);
                  return (
                    <div
                      key={venue.id}
                      className={styles.venueRow}
                      data-testid={`venue-group-venue-${venue.id}`}
                    >
                      <div className={styles.venueMeta}>
                        <Text variant="body" color="primary">
                          {venue.name}
                        </Text>
                        <Badge variant={isLinked ? "accent" : "neutral"} size="sm">
                          {isLinked
                            ? t("settings.venueGroup.activeGroupBadge")
                            : inOther
                              ? t("settings.venueGroup.inOtherGroup")
                              : t("settings.venueGroup.unlinkedBadge")}
                        </Badge>
                      </div>
                      {isOwner && (
                        <Button
                          variant="secondary"
                          size="sm"
                          data-testid={`venue-group-toggle-${venue.id}`}
                          onClick={() => void handleToggleVenueLink(venue.id, venue.name, isLinked)}
                          isLoading={linkingVenueId === venue.id}
                          disabled={isBusy}
                        >
                          {isLinked
                            ? t("settings.venueGroup.unlinkAction")
                            : t("settings.venueGroup.linkAction")}
                        </Button>
                      )}
                    </div>
                  );
                })}
              </div>
              {!isOwner && (
                <Text variant="caption" color="secondary">
                  {t("settings.venueGroup.ownerOnlyLinkHint")}
                </Text>
              )}
            </Stack>
          </Stack>
        ) : (
          <Text variant="caption" color="secondary">
            {t("settings.venueGroup.noGroupYet")}
          </Text>
        )}

        {isOwner ? (
          <>
            <Divider spacing="compact" />
            <Stack gap="sm">
              <Text variant="label" color="secondary">
                {t("settings.venueGroup.createSectionTitle")}
              </Text>
              <div className={styles.formGrid}>
                <div className={styles.fieldGrow}>
                  <Input
                    label={t("settings.venueGroup.nameLabel")}
                    placeholder={t("settings.venueGroup.namePlaceholder")}
                    value={newName}
                    onChange={(e) => handleNameChange(e.target.value)}
                    disabled={isBusy}
                  />
                </div>
                <div className={styles.fieldGrow}>
                  <Input
                    label={t("settings.venueGroup.slugLabel")}
                    placeholder={t("settings.venueGroup.slugPlaceholder")}
                    value={newSlug}
                    onChange={(e) => {
                      setSlugEdited(true);
                      setNewSlug(e.target.value);
                    }}
                    disabled={isBusy}
                  />
                </div>
                <Button
                  variant="secondary"
                  data-testid="venue-group-create-button"
                  onClick={() => void handleCreateGroup()}
                  isLoading={createGroupMutation.isPending}
                  disabled={isBusy}
                >
                  {t("settings.venueGroup.createButton")}
                </Button>
              </div>
            </Stack>
          </>
        ) : (
          !activeGroup && (
            <Text variant="caption" color="secondary">
              {t("settings.venueGroup.ownerOnlyLinkHint")}
            </Text>
          )
        )}
      </Stack>
    </Card>
  );
}
