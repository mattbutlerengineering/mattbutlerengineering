import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import { Badge, EmptyState, Heading, Text } from "@mattbutlerengineering/rialto";
import type { PublicMenuDetail } from "@mbe/types";
import { PageHeader } from "../components/PageHeader.js";
import { formatCurrencyFromCents } from "../utils/format.js";
import styles from "./PublicMenu.module.css";

/**
 * Guest-facing menu, set like a printed menu card: the courses as an index the guest can jump
 * through (a sticky strip on a phone, a column beside the menu from 1025px), each course under a
 * display heading, each dish with its price on a dotted leader, and Book a table as the main action.
 */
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
  const showIndex = sections.length > 1;

  return (
    <main className={`${styles.page} ${conciergeEnabled ? styles.withConciergeClearance : ""}`}>
      <div className={`${styles.sheet} ${showIndex ? styles.sheetWithIndex : ""}`}>
        <header className={styles.header}>
          <PageHeader
            title={menu.name}
            description={
              <div className={styles.lede}>
                <Text variant="body" color="secondary">
                  {venueName}
                </Text>
                {menu.description ? (
                  <Text variant="body" color="secondary">
                    {menu.description}
                  </Text>
                ) : null}
              </div>
            }
            aside={
              venueSlug ? (
                <Link className={styles.bookLink} to={`/book/${venueSlug}`} viewTransition>
                  {t("publicMenu.bookTable")}
                </Link>
              ) : undefined
            }
          />
        </header>

        {showIndex ? (
          <nav className={styles.courses} aria-label={t("publicMenu.coursesNav")}>
            <Text
              variant="label"
              as="span"
              color="secondary"
              className={styles.coursesLabel}
              aria-hidden="true"
            >
              {t("publicMenu.coursesNav")}
            </Text>
            {sections.map((section) => (
              <a key={section.id} className={styles.courseLink} href={`#s-${section.id}`}>
                <Text as="span" className={styles.courseName} data-truncate>
                  {section.name}
                </Text>
              </a>
            ))}
          </nav>
        ) : null}

        <div className={styles.content}>
          {sections.length === 0 ? (
            <EmptyState
              illustration="menus"
              variant="elevated"
              heading={t("publicMenu.emptyMenuHeading")}
              description={t("publicMenu.emptyMenuDescription")}
            />
          ) : (
            sections.map((section) => (
              // Not a named region: two courses may share a name, and the heading already titles it.
              <section key={section.id} className={styles.section}>
                <Heading
                  level={2}
                  size={4}
                  id={`s-${section.id}`}
                  className={styles.sectionHeading}
                >
                  {section.name}
                </Heading>
                <ul className={styles.itemList}>
                  {[...section.items]
                    .sort((a, b) => a.displayOrder - b.displayOrder)
                    .map((item) => {
                      const soldOut = item.status === "SOLD_OUT";
                      return (
                        <li
                          key={item.id}
                          className={`${styles.item} ${soldOut ? styles.itemSoldOut : ""}`}
                        >
                          <div className={styles.itemLine}>
                            <Text
                              variant="body"
                              as="span"
                              color={soldOut ? "secondary" : "primary"}
                              className={styles.itemName}
                            >
                              {item.name}
                            </Text>
                            <Text className={styles.leader} aria-hidden="true" />
                            <Text
                              variant="body"
                              as="span"
                              color={soldOut ? "secondary" : "primary"}
                              className={styles.price}
                            >
                              {formatCurrencyFromCents(
                                item.priceCents,
                                menu.currencyCode,
                                i18n.language
                              )}
                            </Text>
                          </div>
                          {soldOut || item.description ? (
                            <div className={styles.itemMeta}>
                              {soldOut ? (
                                <Badge variant="neutral">{t("publicMenu.soldOut")}</Badge>
                              ) : null}
                              {item.description ? (
                                <Text variant="caption" as="span" color="secondary">
                                  {item.description}
                                </Text>
                              ) : null}
                            </div>
                          ) : null}
                        </li>
                      );
                    })}
                </ul>
              </section>
            ))
          )}
        </div>
      </div>

      <footer className={styles.footer}>
        <Text variant="caption" color="tertiary" align="center">
          {t("publicBooking.poweredBy")}
        </Text>
      </footer>
    </main>
  );
}
