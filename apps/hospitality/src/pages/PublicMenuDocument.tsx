import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import { EmptyState, Text } from "@mattbutlerengineering/rialto";
import type { PublicMenuDetail } from "@mbe/types";
import { PageHeader } from "../components/PageHeader.js";
import { formatCurrencyFromCents } from "../utils/format.js";
import styles from "./PublicMenu.module.css";

/** Guest-facing menu: title, sections in order, items with description and price. */
export function PublicMenuDocument({
  venueName,
  venueSlug,
  menu,
  conciergeEnabled = false,
}: {
  venueName: string;
  venueSlug?: string;
  menu: PublicMenuDetail;
  conciergeEnabled?: boolean;
}) {
  const { t, i18n } = useTranslation();
  const sections = [...menu.sections]
    .filter((section) => section.items.length > 0)
    .sort((a, b) => a.displayOrder - b.displayOrder);

  return (
    <main className={`${styles.page} ${conciergeEnabled ? styles.withConciergeClearance : ""}`}>
      <header className={styles.header}>
        <PageHeader
          title={menu.name}
          description={
            <>
              <Text variant="body" color="secondary">
                {venueName}
              </Text>
              {menu.description ? (
                <Text variant="body" color="secondary">
                  {menu.description}
                </Text>
              ) : null}
              {venueSlug ? (
                <Text variant="body">
                  <Link className={styles.bookLink} to={`/book/${venueSlug}`} viewTransition>
                    {t("publicMenu.bookTable")}
                  </Link>
                </Text>
              ) : null}
            </>
          }
        />
      </header>

      <div className={styles.content}>
        {sections.length === 0 ? (
          <EmptyState
            variant="elevated"
            heading={t("publicMenu.emptyMenuHeading")}
            description={t("publicMenu.emptyMenuDescription")}
          />
        ) : (
          sections.map((section) => (
            <section
              key={section.id}
              className={styles.section}
              aria-labelledby={`s-${section.id}`}
            >
              <Text variant="label" as="h2" color="primary" id={`s-${section.id}`}>
                {section.name}
              </Text>
              <ul className={styles.itemList}>
                {[...section.items]
                  .sort((a, b) => a.displayOrder - b.displayOrder)
                  .map((item) => (
                    <li
                      key={item.id}
                      className={`${styles.item} ${item.status === "SOLD_OUT" ? styles.itemSoldOut : ""}`}
                    >
                      <div className={styles.itemText}>
                        <Text variant="body" as="span" color="primary">
                          {item.name}
                        </Text>
                        {item.description ? (
                          <Text variant="caption" as="span" color="secondary">
                            {item.description}
                          </Text>
                        ) : null}
                        {item.status === "SOLD_OUT" ? (
                          <Text
                            variant="caption"
                            as="span"
                            color="on-accent"
                            className={styles.soldOut}
                          >
                            {t("publicMenu.soldOut")}
                          </Text>
                        ) : null}
                      </div>
                      <Text variant="body" as="span" color="primary" className={styles.price}>
                        {formatCurrencyFromCents(item.priceCents, menu.currencyCode, i18n.language)}
                      </Text>
                    </li>
                  ))}
              </ul>
            </section>
          ))
        )}
      </div>

      <footer className={styles.footer}>
        <Text variant="caption" color="tertiary" align="center">
          {t("publicBooking.poweredBy")}
        </Text>
      </footer>
    </main>
  );
}
