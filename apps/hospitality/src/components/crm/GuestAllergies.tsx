import { useTranslation } from "react-i18next";
import { Stack, Tag, Text } from "@mattbutlerengineering/rialto";
import { ErrorRetryBanner } from "../ErrorRetryBanner.js";
import { useGuest } from "../../hooks/useGuests.js";
import { dietaryRestrictionText, isAllergyTag } from "./guest-signals.js";
import { LatestStaffNote } from "./LatestStaffNote.js";
import { ProfileNotes } from "./ProfileNotes.js";

/** The allergies and notes on a guest's profile, and what stands in for them until the profile is read. */
export function GuestAllergies({ guestId }: { guestId: string }) {
  const { t } = useTranslation();
  const { data: guest, isLoading, error, refetch } = useGuest(guestId);

  // Said here because no allergy tag would otherwise read as no allergy (#14528).
  if (error && !guest) {
    return (
      <ErrorRetryBanner
        title={t("crm.card.loadFailedTitle")}
        error={t("crm.card.loadFailed")}
        onRetry={() => void refetch()}
      />
    );
  }

  if (isLoading) {
    return (
      <Text variant="caption" color="secondary">
        {t("crm.card.checkingAllergies")}
      </Text>
    );
  }

  const allergies = (guest?.dietaryRestrictions ?? []).filter(isAllergyTag);
  return (
    <>
      {allergies.length > 0 && (
        <Stack direction="row" gap="xs" wrap>
          {allergies.map((restriction) => (
            <Tag key={restriction} variant="error">
              {t("timeline.sheet.allergy", { restriction: dietaryRestrictionText(restriction, t) })}
            </Tag>
          ))}
        </Stack>
      )}
      <ProfileNotes notes={guest?.notes} />
      <LatestStaffNote notes={guest?.staffNotes} />
    </>
  );
}
