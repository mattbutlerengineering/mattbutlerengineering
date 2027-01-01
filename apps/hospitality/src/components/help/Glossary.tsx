import { useTranslation } from "react-i18next";
import type { ParseKeys } from "i18next";
import { Heading, Text } from "@mattbutlerengineering/rialto";
import { TerminologyDiagram } from "../terminology/TerminologyDiagram.js";
import { TERM_GROUPS, type TermGroup } from "../../i18n/terminology.js";
import { ResourceChip } from "../../resource-identity/ResourceChip.js";
import { identityForTerm } from "../../resource-identity/registry.js";
import styles from "./Glossary.module.css";

/**
 * "Terminology" on the Help page: what each word the dashboard uses means, grouped by area. The terms come from
 * the glossary modules (`i18n/terminology.ts`), so the page cannot drift from the app's labels;
 * `terminology.test.ts` fails on a glossary entry with no definition.
 */
/** The glossary's sections in order, for the Help page's contents list. */
export const GLOSSARY_SECTIONS: readonly { id: string; title: ParseKeys }[] = [
  ...TERM_GROUPS.map(({ id }) => ({
    id: `terminology-${id}`,
    title: `terminology.groups.${id}` as ParseKeys,
  })),
  { id: "terminology-diagram", title: "terminology.diagram.title" },
];

export function Glossary() {
  const { t } = useTranslation();
  return (
    <>
      {TERM_GROUPS.map((group) => (
        <TermSection key={group.id} group={group} />
      ))}
      <section
        aria-labelledby="terminology-diagram"
        className={`${styles.section} ${styles.diagramSection}`}
      >
        <Heading level={3} size={6} id="terminology-diagram" tabIndex={-1}>
          {t("terminology.diagram.title")}
        </Heading>
        <TerminologyDiagram />
      </section>
    </>
  );
}

function TermSection({ group }: { group: TermGroup }) {
  const { t } = useTranslation();
  const headingId = `terminology-${group.id}`;
  return (
    <section aria-labelledby={headingId} className={styles.section}>
      <Heading level={3} size={6} id={headingId} tabIndex={-1}>
        {t(`terminology.groups.${group.id}` as ParseKeys)}
      </Heading>
      <dl className={styles.terms}>
        {group.terms.map(({ id }) => (
          <div key={id} className={styles.term}>
            <Text as="dt" variant="label" color="primary" className={styles.termName}>
              {identityForTerm(id) ? <ResourceChip resource={id} size={24} /> : null}
              {t(`terminology.terms.${id}` as ParseKeys)}
            </Text>
            <Text
              as="dd"
              variant="body"
              color="primary"
              className={`${styles.definition} ${styles.prose}`}
            >
              {t(`terminology.definitions.${id}` as ParseKeys)}
            </Text>
          </div>
        ))}
      </dl>
    </section>
  );
}
