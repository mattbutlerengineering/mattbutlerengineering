import { useEffect, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { ParseKeys } from "i18next";
import { Link, useLocation } from "react-router";
import { Heading, Text } from "@mattbutlerengineering/rialto";
import { AvailabilityGuide, GUIDE_SECTIONS } from "../components/help/AvailabilityGuide.js";
import { Glossary, GLOSSARY_SECTIONS } from "../components/help/Glossary.js";
import { PageBody } from "../components/PageBody.js";
import { PageHeader } from "../components/PageHeader.js";
import styles from "./HelpPage.module.css";

type Part = {
  readonly id: string;
  readonly title: ParseKeys;
  readonly lead: ParseKeys;
  readonly sections: readonly { id: string; title: ParseKeys }[];
  readonly body: ReactNode;
};

const PARTS: readonly Part[] = [
  {
    id: "availability",
    title: "availabilityHub.guide.title",
    lead: "availabilityHub.guide.description",
    sections: GUIDE_SECTIONS,
    body: <AvailabilityGuide />,
  },
  {
    id: "terminology",
    title: "terminology.title",
    lead: "terminology.description",
    sections: GLOSSARY_SECTIONS,
    body: <Glossary />,
  },
];

/** `/help`: how availability works, then what the dashboard's words mean (#15351). */
export function HelpPage() {
  const { t } = useTranslation();
  const location = useLocation();

  // On `location`, not the hash alone, so picking the same entry twice goes there twice.
  useEffect(() => {
    const target = document.getElementById(location.hash.slice(1));
    target?.scrollIntoView?.({ block: "start" });
    target?.focus({ preventScroll: true });
  }, [location]);

  return (
    <>
      <PageHeader width="reading" title={t("help.title")} description={t("help.description")} />
      <PageBody width="reading">
        <nav aria-label={t("help.contents")} className={styles.contents}>
          {PARTS.map((part) => (
            <div key={part.id}>
              <Link to={`#${part.id}`} className={styles.partLink}>
                {t(part.title)}
              </Link>
              <ul className={styles.sections}>
                {part.sections.map((section) => (
                  <li key={section.id}>
                    <Link to={`#${section.id}`} className={styles.link}>
                      {t(section.title)}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </nav>
      </PageBody>
      {PARTS.map((part) => (
        <section key={part.id} aria-labelledby={part.id} className={styles.part}>
          <Heading level={2} size={4} id={part.id} tabIndex={-1}>
            {t(part.title)}
          </Heading>
          <Text variant="body" color="secondary" className={styles.lead}>
            {t(part.lead)}
          </Text>
          {part.body}
        </section>
      ))}
    </>
  );
}
