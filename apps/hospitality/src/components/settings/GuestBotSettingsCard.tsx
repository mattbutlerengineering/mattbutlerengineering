import { useTranslation } from "react-i18next";
import { Alert, Card, Stack, Text, Toggle, useToast } from "@mattbutlerengineering/rialto";
import { useVenue } from "../../contexts/VenueContext.js";
import { useUpdateVenue } from "../../hooks/useVenues.js";
import { useVenueTeam } from "../../hooks/useVenueTeam.js";
import { useVenueSave } from "../../hooks/useVenueSave.js";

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
  const { isSaving, saveError, save } = useVenueSave(selectedVenueId);

  if (!selectedVenueId || team.data?.viewerRole !== "manager") return null;

  const enabled = selectedVenue?.settings?.guestBotEnabled === true;

  const handleChange = async (next: boolean) => {
    const saved = await save(() =>
      updateVenueMutation.mutateAsync({
        venueId: selectedVenueId,
        data: { guestBotEnabled: next },
      })
    );
    if (saved) toast({ title: t("settings.guestBot.saved"), variant: "success" });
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
