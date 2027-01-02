import { ExperienceSettings } from "../components/golden-hour/experience-settings.js";
import { Activity, useEffect, useState, useCallback, type ReactNode } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { useAuth } from "@mbe/auth/react";
import {
  Alert,
  Button,
  Card,
  Heading,
  Select,
  Skeleton,
  SkeletonGroup,
  Stack,
  Text,
  useToast,
  VisuallyHidden,
} from "@mattbutlerengineering/rialto";
import type { UserPreferences } from "@mbe/types";
import { useCurrentUser, useUpdatePreferences } from "../hooks/useUsers.js";
import { useTheme } from "../hooks/use-theme";
import { PageBody } from "../components/PageBody";
import { PageHeader } from "../components/PageHeader";
import { ErrorRetryBanner } from "../components/ErrorRetryBanner";
import { LanguageRegionCard } from "../components/LanguageRegionCard.js";
import { VenueProfileCard } from "../components/venue-profile/VenueProfileCard.js";
import { GuestTableChoiceCard } from "../components/venue-table-choice/GuestTableChoiceCard.js";
import { TonightNoteCard } from "../components/venue-tonight-note/TonightNoteCard.js";
import { VenueThemeCard } from "../components/venue-theme/VenueThemeCard.js";
import { TeamRolesCard } from "../components/venue-team/TeamRolesCard.js";
import { AccessTokensCard } from "../components/access-tokens/AccessTokensCard.js";
import { AgentMemoryCard } from "../components/agent-memory/AgentMemoryCard.js";
import { AgentAutonomyCard } from "../components/agent-autonomy/AgentAutonomyCard.js";
import { VenueKnowledgeCard } from "../components/settings/VenueKnowledgeCard.js";
import { RemedyPolicyCard } from "../components/settings/RemedyPolicyCard.js";
import { GuestBotSettingsCard } from "../components/settings/GuestBotSettingsCard.js";
import { GuestEmailsSettingsCard } from "../components/settings/GuestEmailsSettingsCard.js";
import { OwnerNotificationCard } from "../components/settings/OwnerNotificationCard.js";
import { TimeUpgradeModeCard } from "../components/settings/TimeUpgradeModeCard.js";
import { ProfileCard } from "../components/settings/ProfileCard.js";
import { ArrivalAlertsCard } from "../components/settings/ArrivalAlertsCard.js";
import { VenueGroupSettingsCard } from "../components/settings/VenueGroupSettingsCard.js";
import { describeApiError } from "../lib/describe-api-error.js";
import {
  requestedSettingsSection,
  SETTINGS_SECTIONS,
  settingsPath,
  type SettingsSection,
} from "../components/settings/settings-sections.js";
import { useVenue } from "../contexts/VenueContext.js";
import { isDemoSessionActive } from "../lib/demo-session.js";
import { useManagerAccess } from "../hooks/useIsManager.js";
import { useVenueTimeUpgradeSettings } from "../hooks/useTimeUpgrades.js";
import { useVenueTeam } from "../hooks/useVenueTeam.js";
import styles from "./SettingsPage.module.css";

/* ── Constants ──────────────────────────────── */

const themeOptions = (t: TFunction) => [
  { value: "system", label: t("settings.theme.system") },
  { value: "light", label: t("settings.theme.light") },
  { value: "dark", label: t("settings.theme.dark") },
];

/* ── Sections ───────────────────────────────── */

/**
 * The section the address asks for, and the ones to list. A Host sees only sections with
 * something they can save; `current` is null while the viewer's role is still being read.
 */
function useSettingsSections(opened: readonly SettingsSection[]): {
  readonly current: SettingsSection | null;
  readonly listed: readonly SettingsSection[];
} {
  const [searchParams] = useSearchParams();
  const { hash } = useLocation();
  const { selectedVenueId } = useVenue();
  const { isManager, isPending } = useManagerAccess();
  const upgrades = useVenueTimeUpgradeSettings({ venueId: selectedVenueId });
  const { data } = upgrades;
  // Once a Host has paused there is nothing left to save, but the open card stays to say so. It
  // also stays on a failed read, to offer Retry.
  const mayPauseUpgrades = data
    ? data.canManage ||
      (data.canPause && (data.timeUpgradeMode !== "DISABLED" || opened.includes("booking")))
    : Boolean(upgrades.error);

  const requested = requestedSettingsSection(searchParams, hash);
  const listed = SETTINGS_SECTIONS.filter(
    (id) =>
      isManager || id === "you" || id === "assistant" || (id === "booking" && mayPauseUpgrades)
  );
  if (listed.includes(requested)) return { current: requested, listed };
  const stillReading = isPending || (requested === "booking" && upgrades.isLoading);
  return { current: stillReading ? null : "you", listed };
}

/* ── Loading skeleton ───────────────────────── */

function SettingsCardsSkeleton() {
  return (
    <SkeletonGroup>
      <Stack gap="lg">
        <Skeleton variant="card" width="100%" height={160} />
        <Skeleton variant="card" width="100%" height={200} />
      </Stack>
    </SkeletonGroup>
  );
}

function SettingsLoadingSkeleton() {
  const { t } = useTranslation();
  return (
    <div>
      <PageHeader
        width="form"
        title={t("settings.title")}
        description={t("settings.description")}
      />
      <PageBody width="form">
        <SettingsCardsSkeleton />
      </PageBody>
    </div>
  );
}

/* ── Main component ─────────────────────────── */

export function SettingsPage() {
  const navigate = useNavigate();
  const { t } = useTranslation();
  const { toast } = useToast();
  const { isLoading: isAuthLoading } = useAuth();
  const { theme: localTheme, setTheme: setLocalTheme } = useTheme();

  const demo = isDemoSessionActive();
  const { data: user, isLoading, error: loadError, refetch } = useCurrentUser();
  const updatePreferencesMutation = useUpdatePreferences();

  const { hash } = useLocation();
  const { selectedVenueId } = useVenue();
  const team = useVenueTeam({ venueId: selectedVenueId });
  const roleFailure = team.error && !team.data ? describeApiError(team.error) : null;
  // Opened sections stay mounted, so unsaved text is still there on the way back.
  const [opened, setOpened] = useState<readonly SettingsSection[]>([]);
  const { current, listed } = useSettingsSections(opened);
  if (current && !opened.includes(current)) setOpened([...opened, current]);

  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const updatePreference = useCallback(
    async <K extends keyof UserPreferences>(key: K, value: UserPreferences[K]) => {
      try {
        setIsSaving(true);
        setError(null);

        await updatePreferencesMutation.mutateAsync({ [key]: value });
        toast({ title: t("settings.saved"), variant: "success" });
      } catch (err) {
        setError(describeApiError(err).detail);
      } finally {
        setIsSaving(false);
      }
    },
    [updatePreferencesMutation, t, toast]
  );

  const isReady = !isAuthLoading && !isLoading && current !== null;
  useEffect(() => {
    if (!isReady || !hash) return;
    const card = document.getElementById(hash.slice(1));
    card?.scrollIntoView?.({ block: "start" });
    card?.focus({ preventScroll: true });
  }, [isReady, hash]);

  // Show skeleton while auth is loading or data is being fetched
  if (!demo && (isAuthLoading || isLoading)) {
    return <SettingsLoadingSkeleton />;
  }

  // Show error banner when user data fails to load
  if (!demo && loadError && !user) {
    const loadFailure = describeApiError(loadError);
    return (
      <div>
        <PageHeader
          width="form"
          title={t("settings.title")}
          description={t("settings.description")}
        />
        <PageBody width="form">
          <ErrorRetryBanner
            title={t("settings.loadError")}
            error={loadFailure.detail}
            details={loadFailure.raw}
            onRetry={refetch}
          />
        </PageBody>
      </div>
    );
  }

  const cards: Record<SettingsSection, ReactNode> = {
    you: (
      <>
        {demo ? (
          <Alert variant="info" title={t("demo.settingsNote")}>
            {t("demo.settingsNote")}
          </Alert>
        ) : (
          user && <ProfileCard user={user} />
        )}

        <Card title={t("settings.appearance.title")}>
          <Stack gap="sm">
            <Text variant="caption" color="secondary">
              {t("settings.appearance.description")}
            </Text>
            <div className={styles.fieldRow}>
              <Select
                label={t("settings.theme.label")}
                options={themeOptions(t)}
                value={localTheme}
                onChange={(value) => {
                  const next = value as "light" | "dark" | "system";
                  setLocalTheme(next);
                  updatePreference("theme", next);
                }}
                disabled={isSaving}
              />
            </div>
          </Stack>
        </Card>

        <LanguageRegionCard />

        <ArrivalAlertsCard />

        <Card title={t("settings.practice.title")}>
          <Stack gap="md">
            <Text variant="caption" color="secondary">
              {t("settings.practice.description")}
            </Text>
            <div>
              <Button variant="secondary" onClick={() => navigate("/timeline?rehearsal=true")}>
                {t("rehearsal.entry.cta")}
              </Button>
            </div>
          </Stack>
        </Card>

        {!demo && <AccessTokensCard />}
        {demo && (
          <Alert variant="info" title={t("demo.settingsNote")}>
            {t("demo.settingsNote")}
          </Alert>
        )}
      </>
    ),
    venue: (
      <>
        <VenueProfileCard />
        {/* Owner-only line shown on the night-of manage page */}
        <TonightNoteCard />
        <VenueGroupSettingsCard />
      </>
    ),
    booking: (
      <>
        <ExperienceSettings />
        <GuestTableChoiceCard />
        <TimeUpgradeModeCard />
        <VenueThemeCard />
      </>
    ),
    messages: demo ? (
      <Alert variant="info" title={t("demo.settingsNote")}>
        {t("demo.settingsNote")}
      </Alert>
    ) : (
      <>
        <GuestEmailsSettingsCard />
        <OwnerNotificationCard />
        {/* Grounds the agent's Recovery Desk reply drafts */}
        <RemedyPolicyCard />
      </>
    ),
    assistant: demo ? (
      <Alert variant="info" title={t("demo.settingsNote")}>
        {t("demo.settingsNote")}
      </Alert>
    ) : (
      <>
        <AgentMemoryCard />
        <AgentAutonomyCard />
        <VenueKnowledgeCard />
        <GuestBotSettingsCard />
      </>
    ),
    team: demo ? (
      <Alert variant="info" title={t("demo.settingsNote")}>
        {t("demo.settingsNote")}
      </Alert>
    ) : (
      <TeamRolesCard />
    ),
  };

  return (
    <div>
      <PageHeader
        width="form"
        title={t("settings.title")}
        description={t("settings.description")}
      />

      <PageBody width="form" data-testid="primary-content">
        <nav aria-label={t("settings.sections.label")}>
          <ul className={styles.sectionLinks}>
            {listed.map((id) => (
              <li key={id}>
                <Link
                  to={settingsPath(id)}
                  className={styles.sectionLink}
                  aria-current={id === current ? "page" : undefined}
                >
                  {t(`settings.sections.${id}`)}
                </Link>
              </li>
            ))}
          </ul>
        </nav>

        {error && (
          <Alert variant="error" title={t("alertTitle.settingsSaveFailed")}>
            {error}
          </Alert>
        )}

        {/* Without the role, a Manager's sections are missing from the list. */}
        {roleFailure && (
          <ErrorRetryBanner
            title={t("settings.team.loadError")}
            error={roleFailure.detail}
            details={roleFailure.raw}
            onRetry={() => void team.refetch()}
          />
        )}

        {current === null && <SettingsCardsSkeleton />}

        {opened
          .filter((id) => listed.includes(id))
          .map((id) => (
            // Activity, not `hidden`: a hidden section's effects stop, so a dialog left open there
            // by the Back button does not hold the keyboard.
            <Activity key={id} mode={id === current ? "visible" : "hidden"}>
              <section className={styles.section} aria-labelledby={`settings-${id}-heading`}>
                <VisuallyHidden>
                  <Heading level={2} size={5} id={`settings-${id}-heading`}>
                    {t(`settings.sections.${id}`)}
                  </Heading>
                </VisuallyHidden>
                <Stack gap="lg">{cards[id]}</Stack>
              </section>
            </Activity>
          ))}
      </PageBody>
    </div>
  );
}
