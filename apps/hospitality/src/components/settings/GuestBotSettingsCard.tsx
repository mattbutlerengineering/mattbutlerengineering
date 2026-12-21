import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert, Card, Stack, Text, Toggle, useToast } from "@mattbutlerengineering/rialto";
import { useVenue } from "../../contexts/VenueContext.js";
import { useUpdateVenue } from "../../hooks/useVenues.js";
import { useVenueTeam } from "../../hooks/useVenueTeam.js";
import { describeApiError } from "../../lib/describe-api-error.js";

/**
 * Manager opt-in switch for `Venue.settings.guestBotEnabled` (#12949).
 * Off by default; hidden for Hosts because venue updates require manager access.
 */
export function GuestBotSettingsCard() {
  const { t } = useTranslation();
  const { toast } = useToast();
  const { selectedVenue, selectedVenueId } = useVenue();
  const updateVenueMutation = useUpdateVenue();
  const team = useVenueTeam({ venueId: selectedVenueId });
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  if (!selectedVenueId || team.data?.viewerRole !== "manager") return null;

  const enabled = selectedVenue?.settings?.guestBotEnabled === true;

  const handleChange = async (next: boolean) => {
    setIsSaving(true);
    setSaveError(null);
    try {
      await updateVenueMutation.mutateAsync({
        venueId: selectedVenueId,
        data: {
          settings: {
            ...(selectedVenue?.settings ?? {}),
            guestBotEnabled: next,
          },
        },
      });
      toast({ title: t("settings.guestBot.saved"), variant: "success" });
    } catch (err) {
      setSaveError(describeApiError(err).detail);
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Card title={t("settings.guestBot.title")}>
      <Stack gap="md">
        {saveError && (
          <Alert variant="error" title={t("alertTitle.saveFailed")}>
            {saveError}
          </Alert>
        )}
        <Toggle
          label={t("settings.guestBot.label")}
          checked={enabled}
          onCheckedChange={(next) => void handleChange(next)}
          disabled={isSaving}
        />
        <Text variant="caption" color="secondary">
          {t("settings.guestBot.hint")}
        </Text>
      </Stack>
    </Card>
  );
}
