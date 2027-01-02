import { useParams, useNavigate, Link } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { EmptyState } from "@mattbutlerengineering/rialto";
import type { PublicGuestBotSlotChip } from "@mbe/types";
import { PageHeader } from "../components/PageHeader.js";
import { mayLoadLater } from "../components/error-page/load-failure.js";
import { TryAgainPage } from "../components/error-page/TryAgainPage.js";
import { WidgetLocaleScope, VenueThemeScope } from "../components/booking-widget/index.js";
import { GuestConciergeTrigger } from "../components/booking-widget/GuestConciergeTrigger.js";
import { usePublicApiClient } from "../hooks/usePublicApiClient.js";
import { useDocumentTitle } from "../hooks/useDocumentTitle.js";
import { PublicMenuDocument } from "./PublicMenuDocument.js";
import styles from "./PublicMenu.module.css";

const BASE_URL = import.meta.env.VITE_API_URL ?? "";

/** Guest-facing single menu: sections in order, items with description and price. */
export function PublicMenuPage() {
  return (
    <WidgetLocaleScope>
      <PublicMenuPageContent />
    </WidgetLocaleScope>
  );
}

function PublicMenuPageContent() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { venueSlug, menuSlug } = useParams<{ venueSlug: string; menuSlug: string }>();
  const publicApiClient = usePublicApiClient({ baseUrl: BASE_URL, maxRetries: 0 });

  const venueQuery = useQuery({
    queryKey: ["publicVenueBySlug", venueSlug],
    queryFn: () => publicApiClient.venues.getBySlug(venueSlug as string),
    enabled: !!venueSlug,
    retry: false,
  });
  const menuQuery = useQuery({
    // Its own key: PublicMenusPage reads the same menu, but without the null.
    queryKey: ["publicMenuPage", venueSlug, menuSlug],
    queryFn: async () => {
      try {
        return await publicApiClient.menus.getPublic(venueSlug as string, menuSlug as string);
      } catch (error) {
        if (mayLoadLater(error)) throw error;
        // Gone is an answer, not a failed refresh: it replaces a menu shown earlier.
        return null;
      }
    },
    enabled: !!venueSlug && !!menuSlug,
    retry: false,
    // Guests keep the menu open through the meal, while dishes sell out.
    refetchOnWindowFocus: true,
  });
  const { data: venueConfig } = useQuery({
    queryKey: ["publicVenueConfig", venueSlug],
    queryFn: () => publicApiClient.venues.getPublicConfig(venueSlug as string),
    enabled: !!venueSlug,
    retry: false,
  });

  const venue = venueQuery.data;
  const menu = menuQuery.data;
  // Only what is still missing counts: a failed refresh leaves the loaded page alone.
  const failed = [venueQuery, menuQuery].filter((q) => q.error && q.data === undefined);
  const isNotFound =
    !venueSlug || !menuSlug || menu === null || failed.some((q) => !mayLoadLater(q.error));
  useDocumentTitle(
    venue && menu
      ? t("publicMenu.menuDocumentTitle", { menu: menu.name, venue: venue.name })
      : isNotFound
        ? t("publicMenu.notFoundHeading")
        : t("publicMenu.loading")
  );

  if (isNotFound) {
    // Generic on purpose: the raw transport error carries the internal endpoint path.
    return (
      <main className={styles.page}>
        <div className={styles.center}>
          <EmptyState
            illustration="menus"
            variant="elevated"
            headingLevel={1}
            heading={t("publicMenu.notFoundHeading")}
            description={t("publicMenu.notFoundDescription")}
            action={
              venueSlug ? (
                <Link className={styles.notFoundLink} to={`/menu/${venueSlug}`}>
                  {t("publicMenu.backToMenus")}
                </Link>
              ) : undefined
            }
          />
        </div>
      </main>
    );
  }

  if (failed[0]) {
    return (
      <main className={styles.page}>
        <TryAgainPage
          error={failed[0].error}
          onRetry={() => failed.forEach((query) => void query.refetch())}
        />
      </main>
    );
  }

  if (!venue || !menu) {
    return (
      <main className={styles.page}>
        <div className={styles.center}>
          <PageHeader title={t("publicMenu.loading")} />
        </div>
      </main>
    );
  }

  const handleSelectSlotChip = (chip: PublicGuestBotSlotChip) => {
    const qs = new URLSearchParams({
      date: chip.date,
      partySize: String(chip.partySize),
      timeSlot: chip.timeSlot,
      ...(chip.sectionId ? { sectionId: chip.sectionId } : {}),
      ...(chip.tableId ? { tableId: chip.tableId } : {}),
    });
    navigate(`/book/${venue.slug}?${qs.toString()}`);
  };

  return (
    <VenueThemeScope theme={venueConfig?.theme}>
      <PublicMenuDocument
        venueName={venue.name}
        venueSlug={venue.slug}
        menu={menu}
        conciergeEnabled={venueConfig?.settings?.guestBotEnabled === true}
      />
      <GuestConciergeTrigger
        enabled={venueConfig?.settings?.guestBotEnabled === true}
        venueSlug={venue.slug}
        venueName={venue.name}
        apiBaseUrl={BASE_URL}
        onSelectSlotChip={handleSelectSlotChip}
      />
    </VenueThemeScope>
  );
}
