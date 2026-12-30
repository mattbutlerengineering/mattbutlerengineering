import { useNavigate, useSearchParams } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Heading, Stack } from "@mattbutlerengineering/rialto";
import { usePublicApiClient } from "../hooks/usePublicApiClient.js";
import { useDocumentTitle } from "../hooks/useDocumentTitle.js";
import {
  VenueThemeScope,
  WidgetLocalePicker,
  WidgetLocaleScope,
} from "../components/booking-widget/index.js";
import { SlotAlertManageView } from "../components/booking-widget/SlotAlertManageView.js";
import styles from "./ManageSlotAlertPage.module.css";

const API_BASE = import.meta.env.VITE_API_URL ?? "";

export function ManageSlotAlertPage() {
  return (
    <WidgetLocaleScope>
      <ManageSlotAlertPageContent />
    </WidgetLocaleScope>
  );
}

function ManageSlotAlertPageContent() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const venueSlug = searchParams.get("venue") || null;
  const manageToken = searchParams.get("token") || null;
  const claimToken = searchParams.get("claim") || null;

  const publicApiClient = usePublicApiClient({ baseUrl: API_BASE, maxRetries: 2 });
  const { data: venueConfig } = useQuery({
    queryKey: ["publicVenueConfig", venueSlug],
    queryFn: () => publicApiClient.venues.getPublicConfig(venueSlug!),
    enabled: Boolean(venueSlug),
    retry: false,
  });

  useDocumentTitle(
    venueConfig
      ? t("bookingWidget.slotAlert.manage.venueDocumentTitle", { venue: venueConfig.name })
      : t("bookingWidget.slotAlert.manage.documentTitle")
  );

  return (
    <VenueThemeScope theme={venueConfig?.theme}>
      <main className={styles.page}>
        <Stack gap="lg" className={styles.content}>
          <WidgetLocalePicker />
          {venueConfig && (
            <Heading as="p" size={4}>
              {venueConfig.name}
            </Heading>
          )}
          <SlotAlertManageView
            api={publicApiClient}
            venueSlug={venueSlug}
            manageToken={manageToken}
            claimToken={claimToken}
            venueTimezone={venueConfig?.ianaTimezone}
            onClaimed={(claim) => {
              if (!venueSlug) return;
              navigate(`/book/${encodeURIComponent(venueSlug)}`, {
                state: { claimedSlotAlert: claim },
              });
            }}
          />
        </Stack>
      </main>
    </VenueThemeScope>
  );
}
