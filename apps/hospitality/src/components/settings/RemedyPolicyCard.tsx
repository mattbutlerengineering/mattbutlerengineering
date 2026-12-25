import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Alert,
  Button,
  Card,
  Input,
  Stack,
  Text,
  TextArea,
  useToast,
} from "@mattbutlerengineering/rialto";
import {
  REMEDY_LATE_SEATING_THRESHOLD_MAX,
  REMEDY_LATE_SEATING_THRESHOLD_MIN,
  REMEDY_POLICY_TEXT_MAX_LENGTH,
  RemedyPolicySchema,
  type RemedyPolicy,
} from "@mbe/types";
import { useVenue } from "../../contexts/VenueContext.js";
import { useUpdateVenue } from "../../hooks/useVenues.js";
import { describeApiError } from "../../lib/describe-api-error.js";
import styles from "./RemedyPolicyCard.module.css";

interface RemedyPolicyDraft {
  lateSeatingThresholdMinutes: string;
  lateSeatingRemedy: string;
  depositDisputeRemedy: string;
  generalRemedy: string;
  toneGuidelines: string;
}

function toDraft(raw: unknown): RemedyPolicyDraft {
  const parsed = RemedyPolicySchema.safeParse(raw);
  const policy: RemedyPolicy = parsed.success ? parsed.data : {};
  return {
    lateSeatingThresholdMinutes:
      policy.lateSeatingThresholdMinutes !== undefined
        ? String(policy.lateSeatingThresholdMinutes)
        : "",
    lateSeatingRemedy: policy.lateSeatingRemedy ?? "",
    depositDisputeRemedy: policy.depositDisputeRemedy ?? "",
    generalRemedy: policy.generalRemedy ?? "",
    toneGuidelines: policy.toneGuidelines ?? "",
  };
}

function buildPayload(draft: RemedyPolicyDraft): RemedyPolicy | null {
  const trimmedThreshold = draft.lateSeatingThresholdMinutes.trim();
  const lateSeatingRemedy = draft.lateSeatingRemedy.trim();
  const depositDisputeRemedy = draft.depositDisputeRemedy.trim();
  const generalRemedy = draft.generalRemedy.trim();
  const toneGuidelines = draft.toneGuidelines.trim();

  const next: RemedyPolicy = {
    ...(trimmedThreshold !== "" ? { lateSeatingThresholdMinutes: Number(trimmedThreshold) } : {}),
    ...(lateSeatingRemedy !== "" ? { lateSeatingRemedy } : {}),
    ...(depositDisputeRemedy !== "" ? { depositDisputeRemedy } : {}),
    ...(generalRemedy !== "" ? { generalRemedy } : {}),
    ...(toneGuidelines !== "" ? { toneGuidelines } : {}),
  };

  return Object.keys(next).length > 0 ? next : null;
}

/**
 * Venue editor for `Venue.settings.remedyPolicy` (#13686): structured rules
 * that ground recovery-desk reply drafts without inventing concessions.
 */
export function RemedyPolicyCard() {
  const { t } = useTranslation();
  const { toast } = useToast();
  const { selectedVenue, selectedVenueId } = useVenue();
  const updateVenueMutation = useUpdateVenue();

  const [draft, setDraft] = useState<RemedyPolicyDraft>(() =>
    toDraft(selectedVenue?.settings?.remedyPolicy)
  );
  const [seededVenueId, setSeededVenueId] = useState(selectedVenueId);
  const [thresholdError, setThresholdError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const savingRef = useRef(false);

  if (selectedVenueId !== seededVenueId) {
    setSeededVenueId(selectedVenueId);
    setDraft(toDraft(selectedVenue?.settings?.remedyPolicy));
    setThresholdError(null);
    setSaveError(null);
  }

  if (!selectedVenueId) return null;

  const isSaving = updateVenueMutation.isPending;

  const updateField = <K extends keyof RemedyPolicyDraft>(field: K, value: string) => {
    setDraft((prev) => ({ ...prev, [field]: value }));
    if (field === "lateSeatingThresholdMinutes") {
      setThresholdError(null);
    }
    setSaveError(null);
  };

  const handleSave = async () => {
    if (savingRef.current) return;

    const trimmedThreshold = draft.lateSeatingThresholdMinutes.trim();
    if (trimmedThreshold !== "") {
      const numeric = Number(trimmedThreshold);
      const valid =
        Number.isInteger(numeric) &&
        numeric >= REMEDY_LATE_SEATING_THRESHOLD_MIN &&
        numeric <= REMEDY_LATE_SEATING_THRESHOLD_MAX;
      if (!valid) {
        setThresholdError(
          t("settings.remedyPolicy.thresholdInvalid", {
            min: REMEDY_LATE_SEATING_THRESHOLD_MIN,
            max: REMEDY_LATE_SEATING_THRESHOLD_MAX,
          })
        );
        return;
      }
    }

    const payload = buildPayload(draft);
    if (payload !== null) {
      const parsed = RemedyPolicySchema.safeParse(payload);
      if (!parsed.success) {
        setSaveError(t("settings.remedyPolicy.validationError"));
        return;
      }
    }

    savingRef.current = true;
    setThresholdError(null);
    setSaveError(null);
    try {
      await updateVenueMutation.mutateAsync({
        venueId: selectedVenueId,
        data: {
          settingsPatch: {
            remedyPolicy: payload,
          },
        },
      });
      toast({ title: t("settings.remedyPolicy.saved"), variant: "success" });
    } catch (err) {
      setSaveError(describeApiError(err, t).detail);
    } finally {
      savingRef.current = false;
    }
  };

  return (
    <div id="remedy-policy">
      <Card title={t("settings.remedyPolicy.title")} data-testid="remedy-policy-card">
        <Stack gap="md">
          <Text variant="caption" color="secondary">
            {t("settings.remedyPolicy.description")}
          </Text>

          {saveError && (
            <Alert variant="error" title={t("alertTitle.saveFailed")}>
              {saveError}
            </Alert>
          )}

          <div className={styles.form}>
            <div className={styles.numberWrap}>
              <Input
                type="number"
                label={t("settings.remedyPolicy.lateSeatingThresholdLabel")}
                min={REMEDY_LATE_SEATING_THRESHOLD_MIN}
                max={REMEDY_LATE_SEATING_THRESHOLD_MAX}
                step={1}
                value={draft.lateSeatingThresholdMinutes}
                onChange={(event) => updateField("lateSeatingThresholdMinutes", event.target.value)}
                error={Boolean(thresholdError)}
                hint={
                  thresholdError ??
                  t("settings.remedyPolicy.lateSeatingThresholdHint", {
                    min: REMEDY_LATE_SEATING_THRESHOLD_MIN,
                    max: REMEDY_LATE_SEATING_THRESHOLD_MAX,
                  })
                }
                disabled={isSaving}
              />
            </div>

            <TextArea
              label={t("settings.remedyPolicy.lateSeatingRemedyLabel")}
              hint={t("settings.remedyPolicy.textHint", { max: REMEDY_POLICY_TEXT_MAX_LENGTH })}
              maxLength={REMEDY_POLICY_TEXT_MAX_LENGTH}
              rows={2}
              value={draft.lateSeatingRemedy}
              onChange={(event) => updateField("lateSeatingRemedy", event.target.value)}
              disabled={isSaving}
            />

            <TextArea
              label={t("settings.remedyPolicy.depositDisputeRemedyLabel")}
              hint={t("settings.remedyPolicy.textHint", { max: REMEDY_POLICY_TEXT_MAX_LENGTH })}
              maxLength={REMEDY_POLICY_TEXT_MAX_LENGTH}
              rows={2}
              value={draft.depositDisputeRemedy}
              onChange={(event) => updateField("depositDisputeRemedy", event.target.value)}
              disabled={isSaving}
            />

            <TextArea
              label={t("settings.remedyPolicy.generalRemedyLabel")}
              hint={t("settings.remedyPolicy.textHint", { max: REMEDY_POLICY_TEXT_MAX_LENGTH })}
              maxLength={REMEDY_POLICY_TEXT_MAX_LENGTH}
              rows={2}
              value={draft.generalRemedy}
              onChange={(event) => updateField("generalRemedy", event.target.value)}
              disabled={isSaving}
            />

            <TextArea
              label={t("settings.remedyPolicy.toneGuidelinesLabel")}
              hint={t("settings.remedyPolicy.textHint", { max: REMEDY_POLICY_TEXT_MAX_LENGTH })}
              maxLength={REMEDY_POLICY_TEXT_MAX_LENGTH}
              rows={2}
              value={draft.toneGuidelines}
              onChange={(event) => updateField("toneGuidelines", event.target.value)}
              disabled={isSaving}
            />
          </div>

          <div className={styles.actions}>
            <Button
              variant="primary"
              data-testid="remedy-policy-save-button"
              onClick={() => void handleSave()}
              isLoading={isSaving}
              disabled={isSaving}
            >
              {t("settings.remedyPolicy.save")}
            </Button>
          </div>
        </Stack>
      </Card>
    </div>
  );
}
