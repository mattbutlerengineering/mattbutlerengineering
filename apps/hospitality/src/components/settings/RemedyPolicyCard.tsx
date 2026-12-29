import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Alert,
  Button,
  Card,
  NumberInput,
  Stack,
  TextArea,
  useToast,
} from "@mattbutlerengineering/rialto";
import type { RemedyPolicy } from "@mbe/types";
import {
  LATE_SEATING_THRESHOLD_MINUTES_MAX,
  LATE_SEATING_THRESHOLD_MINUTES_MIN,
  REMEDY_TEXT_MAX_LENGTH,
  TONE_GUIDELINES_MAX_LENGTH,
} from "@mbe/types/schemas";
import { useVenue } from "../../contexts/VenueContext.js";
import { useUpdateVenue } from "../../hooks/useVenues.js";
import { useIsManager } from "../../hooks/useIsManager.js";
import { describeApiError } from "../../lib/describe-api-error.js";

const DEFAULT_LATE_SEATING_THRESHOLD_MINUTES = 15;

type RemedyDraft = Required<Pick<RemedyPolicy, "lateSeatingThresholdMinutes">> &
  Omit<RemedyPolicy, "lateSeatingThresholdMinutes">;

function draftFrom(policy: RemedyPolicy | undefined): RemedyDraft {
  return {
    lateSeatingThresholdMinutes:
      policy?.lateSeatingThresholdMinutes ?? DEFAULT_LATE_SEATING_THRESHOLD_MINUTES,
    lateSeatingRemedy: policy?.lateSeatingRemedy ?? "",
    depositDisputeRemedy: policy?.depositDisputeRemedy ?? "",
    generalRemedy: policy?.generalRemedy ?? "",
    toneGuidelines: policy?.toneGuidelines ?? "",
  };
}

/** Trims every text field and drops the blank ones, so the agent reads only what's set. */
function toSavedPolicy(draft: RemedyDraft): RemedyPolicy {
  const saved: RemedyPolicy = { lateSeatingThresholdMinutes: draft.lateSeatingThresholdMinutes };
  const textFields = [
    "lateSeatingRemedy",
    "depositDisputeRemedy",
    "generalRemedy",
    "toneGuidelines",
  ] as const;
  for (const field of textFields) {
    const trimmed = draft[field]?.trim();
    if (trimmed) saved[field] = trimmed;
  }
  return saved;
}

/**
 * Operator-authored remedy rules for the agent's Recovery Desk reply tool
 * (Durable Lifecycle & Recovery Desk [7/8], #13686): a late-seating threshold
 * and remedies, plus a tone guideline, all optional.
 */
export function RemedyPolicyCard() {
  const { t } = useTranslation();
  const { toast } = useToast();
  const { selectedVenue, selectedVenueId } = useVenue();
  const updateVenueMutation = useUpdateVenue();
  const isManager = useIsManager();

  const [draft, setDraft] = useState<RemedyDraft>(() =>
    draftFrom(selectedVenue?.settings?.remedyPolicy)
  );
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const [seededVenueId, setSeededVenueId] = useState(selectedVenueId);
  if (selectedVenueId !== seededVenueId) {
    setSeededVenueId(selectedVenueId);
    setDraft(draftFrom(selectedVenue?.settings?.remedyPolicy));
    setSaveError(null);
  }

  // Saving a venue is Manager-only in the API.
  if (!selectedVenueId || !isManager) return null;

  const handleSave = async () => {
    setIsSaving(true);
    setSaveError(null);
    try {
      await updateVenueMutation.mutateAsync({
        venueId: selectedVenueId,
        data: { settingsPatch: { remedyPolicy: toSavedPolicy(draft) } },
      });
      toast({ title: t("settings.remedyPolicy.saved"), variant: "success" });
    } catch (err) {
      setSaveError(describeApiError(err, t).detail);
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Card title={t("settings.remedyPolicy.title")}>
      <Stack gap="md">
        {saveError && (
          <Alert variant="error" title={t("alertTitle.saveFailed")}>
            {saveError}
          </Alert>
        )}
        <NumberInput
          label={t("settings.remedyPolicy.lateSeatingThresholdLabel")}
          hint={t("settings.remedyPolicy.lateSeatingThresholdHint")}
          value={draft.lateSeatingThresholdMinutes}
          onChange={(value) =>
            setDraft((prev) => ({ ...prev, lateSeatingThresholdMinutes: value }))
          }
          min={LATE_SEATING_THRESHOLD_MINUTES_MIN}
          max={LATE_SEATING_THRESHOLD_MINUTES_MAX}
          disabled={isSaving}
        />
        <TextArea
          label={t("settings.remedyPolicy.lateSeatingRemedyLabel")}
          hint={t("settings.remedyPolicy.remedyHint", { max: REMEDY_TEXT_MAX_LENGTH })}
          maxLength={REMEDY_TEXT_MAX_LENGTH}
          rows={2}
          value={draft.lateSeatingRemedy}
          onChange={(event) =>
            setDraft((prev) => ({ ...prev, lateSeatingRemedy: event.target.value }))
          }
          disabled={isSaving}
        />
        <TextArea
          label={t("settings.remedyPolicy.depositDisputeRemedyLabel")}
          hint={t("settings.remedyPolicy.remedyHint", { max: REMEDY_TEXT_MAX_LENGTH })}
          maxLength={REMEDY_TEXT_MAX_LENGTH}
          rows={2}
          value={draft.depositDisputeRemedy}
          onChange={(event) =>
            setDraft((prev) => ({ ...prev, depositDisputeRemedy: event.target.value }))
          }
          disabled={isSaving}
        />
        <TextArea
          label={t("settings.remedyPolicy.generalRemedyLabel")}
          hint={t("settings.remedyPolicy.remedyHint", { max: REMEDY_TEXT_MAX_LENGTH })}
          maxLength={REMEDY_TEXT_MAX_LENGTH}
          rows={2}
          value={draft.generalRemedy}
          onChange={(event) => setDraft((prev) => ({ ...prev, generalRemedy: event.target.value }))}
          disabled={isSaving}
        />
        <TextArea
          label={t("settings.remedyPolicy.toneGuidelinesLabel")}
          hint={t("settings.remedyPolicy.toneGuidelinesHint", { max: TONE_GUIDELINES_MAX_LENGTH })}
          maxLength={TONE_GUIDELINES_MAX_LENGTH}
          rows={2}
          value={draft.toneGuidelines}
          onChange={(event) =>
            setDraft((prev) => ({ ...prev, toneGuidelines: event.target.value }))
          }
          disabled={isSaving}
        />
        <Stack direction="row" gap="sm" justify="end">
          <Button
            variant="primary"
            onClick={() => void handleSave()}
            isLoading={isSaving}
            loadingText={t("settings.remedyPolicy.saving")}
          >
            {t("settings.remedyPolicy.save")}
          </Button>
        </Stack>
      </Stack>
    </Card>
  );
}
