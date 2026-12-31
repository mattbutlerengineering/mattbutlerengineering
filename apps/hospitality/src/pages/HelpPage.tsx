import { useEffect } from "react";
import { useLocation } from "react-router";
import { useTranslation } from "react-i18next";
import { Heading, Text } from "@mattbutlerengineering/rialto";
import { PageBody } from "../components/PageBody.js";
import { PageHeader } from "../components/PageHeader.js";
import { AvailabilityGuideContent } from "./AvailabilityGuidePage.js";
import { TerminologyContent } from "./TerminologyPage.js";
import styles from "./HelpPage.module.css";

/**
 * `/help` (#15351): combines "How availability works" (`/help/availability`) and "Terminology"
 * (`/terminology`) into one Help page with a contents list and deep-link anchors.
 */
export function HelpPage() {
  const { t } = useTranslation();
  const { hash } = useLocation();

  useEffect(() => {
    if (!hash) return;
    const target = document.getElementById(hash.slice(1));
    target?.scrollIntoView?.({ block: "start" });
    target?.focus?.({ preventScroll: true });
  }, [hash]);

  return (
    <>
      <PageHeader width="reading" title={t("help.title")} description={t("help.description")} />
      <PageBody width="reading" data-testid="primary-content">
        <nav aria-label={t("help.contentsLabel")} className={styles.toc}>
          <Text variant="label" color="primary">
            {t("help.contentsLabel")}
          </Text>
          <ul className={styles.tocList}>
            <li>
              <a href="#availability" className={styles.tocLink}>
                {t("availabilityHub.guide.title")}
              </a>
              <ul className={styles.tocSublist}>
                <li>
                  <a href="#guide-overview" className={styles.tocLink}>
                    {t("availabilityHub.guide.overview.heading")}
                  </a>
                </li>
                <li>
                  <a href="#guide-open" className={styles.tocLink}>
                    {t("availabilityHub.guide.whenOpen.heading")}
                  </a>
                </li>
                <li>
                  <a href="#guide-sit" className={styles.tocLink}>
                    {t("availabilityHub.guide.sections.heading")}
                  </a>
                </li>
                <li>
                  <a href="#guide-examples" className={styles.tocLink}>
                    {t("availabilityHub.guide.examples.heading")}
                  </a>
                </li>
                <li>
                  <a href="#guide-troubleshooting" className={styles.tocLink}>
                    {t("availabilityHub.guide.troubleshooting.heading")}
                  </a>
                </li>
              </ul>
            </li>
            <li>
              <a href="#terminology" className={styles.tocLink}>
                {t("terminology.title")}
              </a>
              <ul className={styles.tocSublist}>
                <li>
                  <a href="#terminology-diagram" className={styles.tocLink}>
                    {t("terminology.diagram.title")}
                  </a>
                </li>
              </ul>
            </li>
          </ul>
        </nav>

        <section
          id="availability"
          tabIndex={-1}
          aria-labelledby="help-availability-heading"
          className={styles.majorSection}
        >
          <Heading level={2} size={4} id="help-availability-heading">
            {t("availabilityHub.guide.title")}
          </Heading>
          <Text variant="body" color="secondary">
            {t("availabilityHub.guide.description")}
          </Text>
          <AvailabilityGuideContent headingLevel={3} />
        </section>

        <section
          id="terminology"
          tabIndex={-1}
          aria-labelledby="help-terminology-heading"
          className={styles.majorSection}
        >
          <Heading level={2} size={4} id="help-terminology-heading">
            {t("terminology.title")}
          </Heading>
          <Text variant="body" color="secondary">
            {t("terminology.description")}
          </Text>
          <TerminologyContent headingLevel={3} />
        </section>
      </PageBody>
    </>
  );
}

HelpPage.displayName = "HelpPage";
