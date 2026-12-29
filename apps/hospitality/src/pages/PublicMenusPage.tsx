import { useParams, useNavigate, Link } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { EmptyState, Text } from "@mattbutlerengineering/rialto";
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
import { homeUrl } from "../lib/host-brand.js";

const BASE_URL = import.meta.env.VITE_API_URL ?? "";

// Same public, guest-readable destination PublicBookingPage falls back to.
const FALLBACK_HOME_URL = homeUrl();

/** Guest-facing list of a venue's active menus. Login-free; locale is the guest's own. */
export function PublicMenusPage() {
  return (
    <WidgetLocaleScope>
      <PublicMenusPageContent />
    </WidgetLocaleScope>
  );
}

function PublicMenusPageContent() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { venueSlug } = useParams<{ venueSlug: string }>();
  const publicApiClient = usePublicApiClient({ baseUrl: BASE_URL, maxRetries: 0 });

  const venueQuery = useQuery({
    queryKey: ["publicVenueBySlug", venueSlug],
    queryFn: () => publicApiClient.venues.getBySlug(venueSlug as string),
    enabled: !!venueSlug,
    retry: false,
  });
  const menusQuery = useQuery({
    queryKey: ["publicMenus", venueSlug],
    queryFn: () => publicApiClient.menus.listPublic(venueSlug as string),
    enabled: !!venueSlug,
    retry: false,
    // Guests keep the menu open through the meal, while dishes sell out.
    refetchOnWindowFocus: true,
  });
  // Optional extra: a failed config request leaves stock rialto, never breaks the menu page.
  const { data: venueConfig } = useQuery({
    queryKey: ["publicVenueConfig", venueSlug],
    queryFn: () => publicApiClient.venues.getPublicConfig(venueSlug as string),
    enabled: !!venueSlug,
    retry: false,
  });
  const menus = menusQuery.data
    ? [...menusQuery.data].sort((a, b) => a.displayOrder - b.displayOrder)
    : undefined;
  // A venue with one published menu is the menu. The index otherwise lists
  // several menus; fetching the single menu here is what puts sections and
  // prices on `/menu/:venueSlug` (the "View menu" destination).
  const sole = menus?.length === 1 ? menus[0] : undefined;
  const detailQuery = useQuery({
    queryKey: ["publicMenu", venueSlug, sole?.slug],
    queryFn: () => publicApiClient.menus.getPublic(venueSlug as string, sole?.slug as string),
    enabled: !!venueSlug && !!sole,
    retry: false,
    refetchOnWindowFocus: true,
  });

  const venue = venueQuery.data;
  const menu = sole ? detailQuery.data : undefined;
  // Only what is still missing counts: a failed refresh leaves the loaded page alone.
  const failed = [venueQuery, menusQuery, detailQuery].filter((q) => q.error && !q.data);
  const isNotFound = !venueSlug || failed.some((q) => !mayLoadLater(q.error));
  useDocumentTitle(
    venue && menu
      ? t("publicMenu.menuDocumentTitle", { menu: menu.name, venue: venue.name })
      : isNotFound
        ? t("publicMenu.notFoundHeading")
        : venue
          ? t("publicMenu.menusDocumentTitle", { venue: venue.name })
          : t("publicMenu.loading")
  );

  if (isNotFound) {
    // Generic on purpose: the raw transport error carries the internal endpoint path.
    return (
      <main className={styles.page}>
        <div className={styles.center}>
          <EmptyState
            variant="elevated"
            headingLevel={1}
            heading={t("publicMenu.notFoundHeading")}
            description={t("publicMenu.notFoundDescription")}
            action={
              <a className={styles.notFoundLink} href={FALLBACK_HOME_URL}>
                {t("publicBooking.homeLink")}
              </a>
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

  if (!venue || !menus || (sole && !menu)) {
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

  if (menu) {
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

  return (
    <VenueThemeScope theme={venueConfig?.theme}>
      <main
        className={`${styles.page} ${venueConfig?.settings?.guestBotEnabled === true ? styles.withConciergeClearance : ""}`}
      >
        <header className={styles.header}>
          <PageHeader
            title={venue.name}
            description={
              <>
                <Text variant="body" color="secondary">
                  {t("publicMenu.menusHeading")}
                </Text>
                <Text variant="body">
                  <Link className={styles.bookLink} to={`/book/${venue.slug}`} viewTransition>
                    {t("publicMenu.bookTable")}
                  </Link>
                </Text>
              </>
            }
          />
        </header>

        <div className={styles.content}>
          {menus.length === 0 ? (
            <EmptyState
              variant="elevated"
              heading={t("publicMenu.emptyHeading")}
              description={t("publicMenu.emptyDescription")}
            />
          ) : (
            <ul className={styles.menuList}>
              {menus.map((listed) => (
                <li key={listed.id}>
                  <Link className={styles.menuLink} to={`/menu/${venueSlug}/${listed.slug}`}>
                    <Text variant="label" as="span" color="primary">
                      {listed.name}
                    </Text>
                    {listed.description ? (
                      <Text variant="body" as="p" color="secondary">
                        {listed.description}
                      </Text>
                    ) : null}
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>

        <footer className={styles.footer}>
          <Text variant="caption" color="tertiary" align="center">
            {t("publicBooking.poweredBy")}
          </Text>
        </footer>
      </main>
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
