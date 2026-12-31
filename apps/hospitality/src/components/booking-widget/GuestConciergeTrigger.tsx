import { Suspense, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@mattbutlerengineering/rialto";
import type { PublicGuestBotSlotChip } from "@mbe/types";
import styles from "./GuestConciergeTrigger.module.css";
import { lazyPage } from "../../utils/lazy-page.js";

const LazyGuestConciergeSheet = lazyPage(
  () => import("./GuestConciergeSheet.js"),
  "GuestConciergeSheet"
);

export interface BookingPrefill {
  readonly key: string;
  readonly date: string;
  readonly partySize: number;
  readonly timeSlot?: string;
  readonly sectionId?: string | null;
  readonly tableId?: string | null;
}

function isValidCalendarDate(date: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day
  );
}

const MAX_PREFILL_PARTY_SIZE = 20;

export function readBookingPrefill(searchParams: URLSearchParams): BookingPrefill | null {
  const date = searchParams.get("date");
  if (!date || !isValidCalendarDate(date)) return null;
  const party = Number(searchParams.get("partySize"));
  const partySize =
    Number.isInteger(party) && party >= 1 ? Math.min(MAX_PREFILL_PARTY_SIZE, party) : 2;
  const sectionId = searchParams.get("sectionId") || null;
  const tableId = searchParams.get("tableId") || null;
  return {
    key: `${date}:${partySize}`,
    date,
    partySize,
    timeSlot: searchParams.get("timeSlot") || searchParams.get("time") || undefined,
    ...(sectionId !== null ? { sectionId } : {}),
    ...(tableId !== null ? { tableId } : {}),
  };
}

function slotChipToPrefill(chip: PublicGuestBotSlotChip): BookingPrefill {
  return { ...chip, key: `${chip.date}:${chip.timeSlot}:${Date.now()}` };
}

export function useBookingPrefill(searchParams: URLSearchParams) {
  const [prefill, setPrefill] = useState<BookingPrefill | null>(() =>
    readBookingPrefill(searchParams)
  );
  const urlKey = searchParams.toString();
  const [lastUrlKey, setLastUrlKey] = useState(urlKey);
  if (urlKey !== lastUrlKey) {
    setLastUrlKey(urlKey);
    const next = readBookingPrefill(searchParams);
    if (next) setPrefill(next);
  }
  return {
    prefill,
    applySlotChip: (chip: PublicGuestBotSlotChip) => setPrefill(slotChipToPrefill(chip)),
  };
}

export interface GuestConciergeTriggerProps {
  readonly enabled: boolean;
  readonly venueSlug: string;
  readonly venueName: string;
  readonly apiBaseUrl: string;
  readonly onSelectSlotChip?: (chip: PublicGuestBotSlotChip) => void;
  readonly defaultDate?: string;
  readonly defaultPartySize?: number;
}

/**
 * Lightweight trigger pill that lazy-loads `GuestConciergeSheet` only on click (#12949).
 */
export function GuestConciergeTrigger({
  enabled,
  venueSlug,
  venueName,
  apiBaseUrl,
  onSelectSlotChip,
  defaultDate,
  defaultPartySize,
}: GuestConciergeTriggerProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [hasOpened, setHasOpened] = useState(false);

  if (!enabled) return null;

  const handleOpen = () => {
    setHasOpened(true);
    setOpen(true);
  };

  return (
    <>
      <Button variant="primary" className={styles.pill} onClick={handleOpen}>
        {t("guestBot.ask")}
      </Button>
      {hasOpened ? (
        <Suspense fallback={null}>
          <LazyGuestConciergeSheet
            key={venueSlug}
            venueSlug={venueSlug}
            venueName={venueName}
            apiBaseUrl={apiBaseUrl}
            open={open}
            onClose={() => setOpen(false)}
            onSelectSlotChip={(chip) => {
              onSelectSlotChip?.(chip);
              setOpen(false);
            }}
            defaultDate={defaultDate}
            defaultPartySize={defaultPartySize}
          />
        </Suspense>
      ) : null}
    </>
  );
}
