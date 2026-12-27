import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Alert, Button, Card, Input, Stack, Text, useToast } from "@mattbutlerengineering/rialto";
import { OwnerNotificationEmailSchema } from "@mbe/types";
import { useVenue } from "../../contexts/VenueContext.js";
import { useUpdateVenue } from "../../hooks/useVenues.js";
import { useVenueTeam } from "../../hooks/useVenueTeam.js";
import { describeApiError } from "../../lib/describe-api-error.js";

/**
 * Manager setting for `Venue.settings.ownerNotificationEmail`, where Big Table
 * requests and answers are emailed (#13980). Hidden for Hosts because venue
 * updates require manager access.
 */
export function OwnerNotificationCard() {
  const { selectedVenueId } = useVenue();
  const team = useVenueTeam({ venueId: selectedVenueId });
  if (!selectedVenueId || team.data?.viewerRole !== "manager") return null;
  // Keyed so a draft never carries over to another venue.
  return <OwnerNotificationForm key={selectedVenueId} venueId={selectedVenueId} />;
}

function OwnerNotificationForm({ venueId }: { venueId: string }) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const { selectedVenue } = useVenue();
  const updateVenue = useUpdateVenue();
  const [draft, setDraft] = useState<string | null>(null);
  const [isInvalid, setIsInvalid] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const value = draft ?? selectedVenue?.settings?.ownerNotificationEmail ?? "";

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const email = value.trim();
    const valid = email === "" || OwnerNotificationEmailSchema.safeParse(email).success;
    setIsInvalid(!valid);
    if (!valid) return;
    setIsSaving(true);
    setSaveError(null);
    try {
      await updateVenue.mutateAsync({
        venueId,
        data: { settingsPatch: { ownerNotificationEmail: email === "" ? null : email } },
      });
      toast({ title: t("settings.ownerNotification.saved"), variant: "success" });
    } catch (error) {
      setSaveError(describeApiError(error).detail);
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Card title={t("settings.ownerNotification.title")}>
      <form onSubmit={(event) => void handleSubmit(event)} noValidate>
        <Stack gap="sm">
          <Text variant="caption" color="secondary">
            {t("settings.ownerNotification.description")}
          </Text>
          {saveError ? (
            <Alert variant="error" title={t("alertTitle.saveFailed")}>
              {saveError}
            </Alert>
          ) : null}
          <Input
            type="email"
            autoComplete="off"
            label={t("settings.ownerNotification.label")}
            hint={isInvalid ? t("settings.ownerNotification.error") : undefined}
            error={isInvalid}
            value={value}
            onChange={(event) => {
              setDraft(event.target.value);
              setIsInvalid(false);
            }}
            disabled={isSaving}
          />
          <Stack direction="row" justify="end">
            <Button type="submit" variant="secondary" disabled={isSaving}>
              {t("settings.ownerNotification.save")}
            </Button>
          </Stack>
        </Stack>
      </form>
    </Card>
  );
}
