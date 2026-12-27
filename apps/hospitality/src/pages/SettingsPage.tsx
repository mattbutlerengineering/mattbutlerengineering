import { ExperienceSettings } from "../components/golden-hour/experience-settings.js";
import { useState, useCallback } from "react";
import { useNavigate } from "react-router";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { useAuth } from "@mbe/auth/react";
import {
  Alert,
  Button,
  Card,
  Divider,
  Select,
  Skeleton,
  SkeletonGroup,
  Stack,
  Text,
  Toggle,
  useToast,
} from "@mattbutlerengineering/rialto";
import type { UserPreferences } from "@mbe/types";
import { useCurrentUser, useUpdatePreferences } from "../hooks/useUsers.js";
import { useTheme } from "../hooks/use-theme";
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
import { VenueGroupSettingsCard } from "../components/settings/VenueGroupSettingsCard.js";
import { describeApiError } from "../lib/describe-api-error.js";
import { availabilityPath } from "../components/availability/availability-address.js";
import styles from "./SettingsPage.module.css";

/* ── Constants ──────────────────────────────── */

const themeOptions = (t: TFunction) => [
  { value: "system", label: t("settings.theme.system") },
  { value: "light", label: t("settings.theme.light") },
  { value: "dark", label: t("settings.theme.dark") },
];

/* ── Loading skeleton ───────────────────────── */

function SettingsLoadingSkeleton() {
  const { t } = useTranslation();
  return (
    <div>
      <PageHeader title={t("settings.title")} description={t("settings.description")} />
      <SkeletonGroup>
        <div className={styles.layout}>
          <div className={styles.main}>
            <Stack gap="lg">
              <Skeleton variant="card" width="100%" height={160} />
              <Skeleton variant="card" width="100%" height={200} />
              <Skeleton variant="card" width="100%" height={260} />
            </Stack>
          </div>
          <div className={styles.sidebar}>
            <Skeleton variant="card" width="100%" height={160} />
          </div>
        </div>
      </SkeletonGroup>
    </div>
  );
}

/* ── Main component ─────────────────────────── */

export function SettingsPage() {
  const navigate = useNavigate();
  const { t } = useTranslation();
  const { toast } = useToast();
  const { isLoading: isAuthLoading, signOut } = useAuth();
  const { theme: localTheme, setTheme: setLocalTheme } = useTheme();

  const { data: user, isLoading, error: loadError, refetch } = useCurrentUser();
  const updatePreferencesMutation = useUpdatePreferences();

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

  // Show skeleton while auth is loading or data is being fetched
  if (isAuthLoading || isLoading) {
    return <SettingsLoadingSkeleton />;
  }

  // Show error banner when user data fails to load
  if (loadError && !user) {
    const loadFailure = describeApiError(loadError);
    return (
      <div>
        <PageHeader title={t("settings.title")} description={t("settings.description")} />
        <ErrorRetryBanner
          title={t("settings.loadError")}
          error={loadFailure.detail}
          details={loadFailure.raw}
          onRetry={refetch}
        />
      </div>
    );
  }

  const preferences = user?.preferences ?? {};

  return (
    <div>
      <PageHeader title={t("settings.title")} description={t("settings.description")} />

      <Stack gap="md">
        {error && (
          <Alert variant="error" title={t("alertTitle.settingsSaveFailed")}>
            {error}
          </Alert>
        )}
      </Stack>

      <div className={styles.layout} data-testid="primary-content">
        {/* ── Main column ─────────────────────── */}
        <div className={styles.main}>
          <Stack gap="xl">
            <section aria-labelledby="settings-personal-heading">
              <Stack gap="lg">
                <Text
                  as="h2"
                  id="settings-personal-heading"
                  variant="label"
                  color="secondary"
                  className={styles.sectionLabel}
                >
                  {t("settings.sections.personal")}
                </Text>

                {/* Appearance */}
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

                {/* Notifications */}
                <Card title={t("settings.notifications.title")}>
                  <Stack gap="sm">
                    <Text variant="caption" color="secondary">
                      {t("settings.notifications.description")}
                    </Text>

                    <div className={styles.toggleRow}>
                      <Toggle
                        label={t("settings.notifications.email")}
                        checked={preferences.emailNotifications ?? true}
                        onCheckedChange={(checked) =>
                          updatePreference("emailNotifications", checked)
                        }
                        disabled={isSaving}
                      />
                      <Text
                        variant="caption"
                        color="secondary"
                        className={styles.toggleDescription}
                      >
                        {t("settings.notifications.emailHint")}
                      </Text>
                    </div>

                    <Divider spacing="compact" />

                    <div className={styles.toggleRow}>
                      <Toggle
                        label={t("settings.notifications.marketing")}
                        checked={preferences.marketingEmails ?? false}
                        onCheckedChange={(checked) => updatePreference("marketingEmails", checked)}
                        disabled={isSaving}
                      />
                      <Text
                        variant="caption"
                        color="secondary"
                        className={styles.toggleDescription}
                      >
                        {t("settings.notifications.marketingHint")}
                      </Text>
                    </div>
                  </Stack>
                </Card>

                <LanguageRegionCard />

                <AgentMemoryCard />
                <AgentAutonomyCard />
              </Stack>
            </section>

            <section aria-labelledby="settings-venue-heading">
              <Stack gap="lg">
                <Text
                  as="h2"
                  id="settings-venue-heading"
                  variant="label"
                  color="secondary"
                  className={styles.sectionLabel}
                >
                  {t("settings.sections.venue")}
                </Text>

                {/* Venue Profile — what guests see on the public booking page */}
                <VenueProfileCard />

                {/* Tonight note — owner-only line shown on the night-of manage page */}
                <TonightNoteCard />

                {/* Shared Venue Knowledge Base — policies, FAQs, dietary notes, shift playbooks */}
                <VenueKnowledgeCard />

                {/* Remedy policy — grounds the agent's Recovery Desk reply drafts */}
                <RemedyPolicyCard />

                <ExperienceSettings />
                <GuestTableChoiceCard />
                <GuestEmailsSettingsCard />
                <OwnerNotificationCard />
                <TimeUpgradeModeCard />
                <GuestBotSettingsCard />
                <VenueGroupSettingsCard />

                {/* Team — Manager / Host roles and the Host emergency-close grant */}
                <TeamRolesCard />
              </Stack>
            </section>
          </Stack>
        </div>

        {/* ── Sidebar column ──────────────────── */}
        <div className={styles.sidebar}>
          <Stack gap="lg">
            <Card title={t("settings.venue.title")}>
              <Stack gap="md">
                <Text variant="caption" color="secondary">
                  {t("settings.venue.description")}
                </Text>
                <Button
                  variant="secondary"
                  onClick={() => navigate(availabilityPath({ view: "hub" }))}
                >
                  {t("nav.items.availability")}
                </Button>
                <Button variant="secondary" onClick={() => navigate("/timeline?rehearsal=true")}>
                  {t("rehearsal.entry.cta")}
                </Button>
              </Stack>
            </Card>

            <Card title={t("settings.help.title")}>
              <Stack gap="md">
                <Text variant="caption" color="secondary">
                  {t("settings.help.description")}
                </Text>
                <Button variant="secondary" onClick={() => navigate("/terminology")}>
                  {t("terminology.title")}
                </Button>
              </Stack>
            </Card>

            <VenueThemeCard />

            <AccessTokensCard />

            <Card title={t("settings.account.title")}>
              <Stack gap="md">
                <div>
                  <Text variant="caption" color="secondary">
                    {t("settings.account.signedInAs")}
                  </Text>
                  <Text variant="body" color="primary">
                    {user?.email}
                  </Text>
                </div>
                <Divider spacing="compact" />
                <Button variant="secondary" onClick={() => signOut()}>
                  {t("settings.account.signOut")}
                </Button>
              </Stack>
            </Card>
          </Stack>
        </div>
      </div>
    </div>
  );
}
