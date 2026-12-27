import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert, Card, Divider, Stack, Text, Toggle, useToast } from "@mattbutlerengineering/rialto";
import type { VenueSettingsPatch } from "@mbe/types";
import { useVenue } from "../../contexts/VenueContext.js";
import { useUpdateVenue } from "../../hooks/useVenues.js";
import { useVenueTeam } from "../../hooks/useVenueTeam.js";
import { describeApiError } from "../../lib/describe-api-error.js";
import { PostVisitDelayForm } from "./PostVisitDelayForm.js";

/**
 * Manager settings for guest emails: the confirmation and reminder switches
 * (#13791, on when unset) and the post-visit feedback switch and delay (#14092,
 * off when unset). Email only. Hidden for Hosts because venue updates require
 * manager access.
 */
export function GuestEmailsSettingsCard() {
  const { t } = useTranslation();
  const { toast } = useToast();
  const { selectedVenue, selectedVenueId } = useVenue();
  const updateVenueMutation = useUpdateVenue();
  const team = useVenueTeam({ venueId: selectedVenueId });
  const [isSaving, setIsSaving] = useState(false);
  const [saveErrorState, setSaveErrorState] = useState<{
    venueId: string;
    message: string;
  } | null>(null);

  if (!selectedVenueId || team.data?.viewerRole !== "manager") return null;

  const saveError = saveErrorState?.venueId === selectedVenueId ? saveErrorState.message : null;
  const confirmationEnabled = selectedVenue?.settings?.confirmationEmailEnabled !== false;
  const reminderEnabled = selectedVenue?.settings?.reminderEmailEnabled !== false;
  const postVisitEnabled = selectedVenue?.settings?.postVisitEmailEnabled === true;

  const save = async (settingsPatch: VenueSettingsPatch) => {
    setIsSaving(true);
    setSaveErrorState(null);
    try {
      await updateVenueMutation.mutateAsync({ venueId: selectedVenueId, data: { settingsPatch } });
      toast({ title: t("settings.guestEmails.saved"), variant: "success" });
    } catch (err) {
      setSaveErrorState({ venueId: selectedVenueId, message: describeApiError(err).detail });
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Card title={t("settings.guestEmails.title")} data-testid="guest-emails-settings-card">
      <Stack gap="md">
        <Text variant="caption" color="secondary">
          {t("settings.guestEmails.description")}
        </Text>

        {saveError && (
          <Alert variant="error" title={t("alertTitle.saveFailed")}>
            {saveError}
          </Alert>
        )}

        <Stack gap="xs">
          <Toggle
            label={t("settings.guestEmails.confirmationLabel")}
            checked={confirmationEnabled}
            onCheckedChange={(next) => void save({ confirmationEmailEnabled: next })}
            disabled={isSaving}
          />
          <Text variant="caption" color="secondary">
            {t("settings.guestEmails.confirmationHint")}
          </Text>
        </Stack>

        <Divider spacing="compact" />

        <Stack gap="xs">
          <Toggle
            label={t("settings.guestEmails.reminderLabel")}
            checked={reminderEnabled}
            onCheckedChange={(next) => void save({ reminderEmailEnabled: next })}
            disabled={isSaving}
          />
          <Text variant="caption" color="secondary">
            {t("settings.guestEmails.reminderHint")}
          </Text>
        </Stack>

        <Divider spacing="compact" />

        <Stack gap="xs">
          <Toggle
            label={t("settings.guestEmails.postVisitLabel")}
            checked={postVisitEnabled}
            onCheckedChange={(next) => void save({ postVisitEmailEnabled: next })}
            disabled={isSaving}
          />
          <Text variant="caption" color="secondary">
            {t("settings.guestEmails.postVisitHint")}
          </Text>
        </Stack>

        <PostVisitDelayForm
          key={selectedVenueId}
          storedHours={selectedVenue?.settings?.postVisitDelayHours}
          disabled={isSaving}
          onSave={(hours) => void save({ postVisitDelayHours: hours })}
        />
      </Stack>
    </Card>
  );
}
