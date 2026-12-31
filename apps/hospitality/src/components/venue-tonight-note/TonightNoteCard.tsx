import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert, Button, Card, Stack, TextArea, useToast } from "@mattbutlerengineering/rialto";
import { TONIGHT_NOTE_MAX_LENGTH } from "@mbe/types/schemas";
import { useVenue } from "../../contexts/VenueContext.js";
import { useUpdateVenue } from "../../hooks/useVenues.js";
import { useVenueTeam } from "../../hooks/useVenueTeam.js";
import { useVenueSave } from "../../hooks/useVenueSave.js";

/**
 * Owner editor for `Venue.settings.tonightNote`, the line guests see on the
 * night-of manage page. Hidden for non-owners; the API enforces the same rule.
 */
export function TonightNoteCard() {
  const { t } = useTranslation();
  const { toast } = useToast();
  const { selectedVenue, selectedVenueId } = useVenue();
  const updateVenueMutation = useUpdateVenue();
  const team = useVenueTeam({ venueId: selectedVenueId });
  const isOwner = team.data?.viewerCanChangeOwners === true;

  const [note, setNote] = useState(selectedVenue?.settings?.tonightNote ?? "");
  const { isSaving, saveError, save, clearError } = useVenueSave(selectedVenueId);

  const [seededVenueId, setSeededVenueId] = useState(selectedVenueId);
  if (selectedVenueId !== seededVenueId) {
    setSeededVenueId(selectedVenueId);
    setNote(selectedVenue?.settings?.tonightNote ?? "");
  }

  if (!selectedVenueId || !isOwner) return null;

  const handleSave = async () => {
    const saved = await save(() =>
      updateVenueMutation.mutateAsync({
        venueId: selectedVenueId,
        data: {
          settingsPatch: {
            tonightNote: note.trim().length > 0 ? note.trim() : null,
          },
        },
      })
    );
    if (saved) toast({ title: t("settings.tonightNote.saved"), variant: "success" });
  };

  return (
    <Card title={t("settings.tonightNote.title")}>
      <Stack gap="md">
        {saveError && (
          <Alert variant="error" title={t("alertTitle.saveFailed")}>
            {saveError}
          </Alert>
        )}
        <TextArea
          label={t("settings.tonightNote.label")}
          hint={t("settings.tonightNote.hint", { max: TONIGHT_NOTE_MAX_LENGTH })}
          maxLength={TONIGHT_NOTE_MAX_LENGTH}
          value={note}
          onChange={(event) => {
            setNote(event.target.value);
            clearError();
          }}
          disabled={isSaving}
        />
        <Stack direction="row" gap="sm" justify="end">
          <Button
            variant="primary"
            onClick={handleSave}
            isLoading={isSaving}
            loadingText={t("settings.tonightNote.saving")}
          >
            {t("settings.tonightNote.save")}
          </Button>
        </Stack>
      </Stack>
    </Card>
  );
}
