import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert, Card, Stack, Text, Toggle, useToast } from "@mattbutlerengineering/rialto";
import { useVenue } from "../../contexts/VenueContext.js";
import { useUpdateVenue } from "../../hooks/useVenues.js";
import { useVenueTeam } from "../../hooks/useVenueTeam.js";
import { describeApiError } from "../../lib/describe-api-error.js";

/**
 * Manager switch for `Venue.guestTableChoice`: whether guests may pick a
 * specific table while booking. Off by default; hidden for Hosts because the
 * venue update route refuses them.
 */
export function GuestTableChoiceCard() {
  const { t } = useTranslation();
  const { toast } = useToast();
  const { selectedVenue, selectedVenueId } = useVenue();
  const updateVenueMutation = useUpdateVenue();
  const team = useVenueTeam({ venueId: selectedVenueId });
  const [isSaving, setIsSaving] = useState(false);
  // A failed save belongs to the venue it was for, also when it fails after a switch (#14951).
  const [failed, setFailed] = useState<{ venueId: string; message: string } | null>(null);
  const saveError = failed?.venueId === selectedVenueId ? failed.message : null;

  if (!selectedVenueId || team.data?.viewerRole !== "manager") return null;

  const handleChange = async (enabled: boolean) => {
    setIsSaving(true);
    setFailed(null);
    try {
      await updateVenueMutation.mutateAsync({
        venueId: selectedVenueId,
        data: { guestTableChoice: enabled },
      });
      toast({ title: t("settings.tableChoice.saved"), variant: "success" });
    } catch (err) {
      setFailed({ venueId: selectedVenueId, message: describeApiError(err).detail });
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Card title={t("settings.tableChoice.title")}>
      <Stack gap="md">
        {saveError && (
          <Alert variant="error" title={t("alertTitle.saveFailed")}>
            {saveError}
          </Alert>
        )}
        <Toggle
          label={t("settings.tableChoice.label")}
          checked={selectedVenue?.guestTableChoice ?? false}
          onCheckedChange={(enabled) => void handleChange(enabled)}
          disabled={isSaving}
        />
        <Text variant="caption" color="secondary">
          {t("settings.tableChoice.hint")}
        </Text>
      </Stack>
    </Card>
  );
}
