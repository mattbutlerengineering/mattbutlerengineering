import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert, Button, Card, Stack, TextArea, useToast } from "@mattbutlerengineering/rialto";
import { TONIGHT_NOTE_MAX_LENGTH } from "@mbe/types/schemas";
import { useVenue } from "../../contexts/VenueContext.js";
import { useUpdateVenue } from "../../hooks/useVenues.js";
import { useVenueTeam } from "../../hooks/useVenueTeam.js";
import { describeApiError } from "../../lib/describe-api-error.js";

type SavePhase = "idle" | "saving" | "failed";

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
  const isOwner = team.data?.members.some((m) => m.isViewer && m.isOwner) ?? false;

  const [note, setNote] = useState(selectedVenue?.settings?.tonightNote ?? "");
  const [phase, setPhase] = useState<SavePhase>("idle");
  const [saveError, setSaveError] = useState<string | null>(null);
  const savingRef = useRef(false);

  const [seededVenueId, setSeededVenueId] = useState(selectedVenueId);
  if (selectedVenueId !== seededVenueId) {
    setSeededVenueId(selectedVenueId);
    setNote(selectedVenue?.settings?.tonightNote ?? "");
    setPhase("idle");
    setSaveError(null);
  }

  if (!selectedVenueId || !isOwner) return null;

  const handleSave = async () => {
    if (savingRef.current) return;
    savingRef.current = true;
    setPhase("saving");
    setSaveError(null);
    try {
      await updateVenueMutation.mutateAsync({
        venueId: selectedVenueId,
        data: {
          settingsPatch: {
            tonightNote: note.trim().length > 0 ? note.trim() : null,
          },
        },
      });
      setPhase("idle");
      toast({ title: t("settings.tonightNote.saved"), variant: "success" });
    } catch (err) {
      setSaveError(describeApiError(err).detail);
      setPhase("failed");
    } finally {
      savingRef.current = false;
    }
  };

  const isSaving = phase === "saving";

  return (
    <Card title={t("settings.tonightNote.title")}>
      <Stack gap="md">
        {phase === "failed" && saveError && (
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
            setPhase("idle");
          }}
          disabled={isSaving}
        />
        <Stack direction="row" gap="sm" justify="end">
          <Button variant="primary" onClick={handleSave} disabled={isSaving}>
            {isSaving ? t("settings.tonightNote.saving") : t("settings.tonightNote.save")}
          </Button>
        </Stack>
      </Stack>
    </Card>
  );
}
