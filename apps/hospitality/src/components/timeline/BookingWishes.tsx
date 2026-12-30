import { useTranslation } from "react-i18next";
import { Badge, Stack, Text } from "@mattbutlerengineering/rialto";
import type { Reservation } from "@mbe/types";
import { occasionText, seatingText } from "../../utils/booking-wishes.js";

/** The occasion and seating request given with a booking. Renders nothing when there is neither. */
export function BookingWishes({
  reservation,
}: {
  reservation: Pick<Reservation, "occasion" | "seatingPreference">;
}) {
  const { t } = useTranslation();
  const occasion = occasionText(t, reservation.occasion);
  const seating = seatingText(t, reservation.seatingPreference);
  if (!occasion && !seating) return null;

  return (
    <Stack direction="row" gap="sm" align="center" wrap>
      {occasion && (
        <Badge variant="accent" size="sm">
          {occasion}
        </Badge>
      )}
      {seating && (
        <Text variant="caption" color="secondary">
          {t("briefing.prefers", { seating })}
        </Text>
      )}
    </Stack>
  );
}
