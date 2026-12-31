import { useTranslation } from "react-i18next";
import type { ParseKeys } from "i18next";
import { Heading, Text } from "@mattbutlerengineering/rialto";
import { PageBody } from "../components/PageBody.js";
import { PageHeader } from "../components/PageHeader.js";
import { TerminologyDiagram } from "../components/terminology/TerminologyDiagram.js";
import { TERM_GROUPS, type TermGroup } from "../i18n/terminology.js";
import { ResourceChip } from "../resource-identity/ResourceChip.js";
import { identityForTerm } from "../resource-identity/registry.js";
import styles from "./TerminologyPage.module.css";

/**
 * `terminology`: what each word the dashboard uses means, grouped by area. The terms come from
 * the glossary modules (`i18n/terminology.ts`), so the page cannot drift from the app's labels;
 * `terminology.test.ts` fails on a glossary entry with no definition.
 */
export function TerminologyContent({ headingLevel = 3 }: { readonly headingLevel?: 2 | 3 }) {
  const { t } = useTranslation();
  return (
    <>
      {TERM_GROUPS.map((group) => (
        <TermSection key={group.id} group={group} headingLevel={headingLevel} />
      ))}
      <section aria-labelledby="terminology-diagram" className={styles.section}>
        <Heading level={headingLevel} size={5} id="terminology-diagram">
          {t("terminology.diagram.title")}
        </Heading>
        <TerminologyDiagram />
      </section>
    </>
  );
}

export function TerminologyPage() {
  const { t } = useTranslation();
  return (
    <>
      <PageHeader
        width="reading"
        title={t("terminology.title")}
        description={t("terminology.description")}
      />
      <PageBody width="reading">
        {TERM_GROUPS.map((group) => (
          <TermSection key={group.id} group={group} headingLevel={2} />
        ))}
      </PageBody>
      <section
        aria-labelledby="terminology-diagram"
        className={`${styles.section} ${styles.diagramSection}`}
      >
        <Heading level={2} size={5} id="terminology-diagram">
          {t("terminology.diagram.title")}
        </Heading>
        <TerminologyDiagram />
      </section>
    </>
  );
}

TerminologyPage.displayName = "TerminologyPage";

function TermSection({ group, headingLevel = 2 }: { group: TermGroup; headingLevel?: 2 | 3 }) {
  const { t } = useTranslation();
  const headingId = `terminology-${group.id}`;
  return (
    <section aria-labelledby={headingId} className={styles.section}>
      <Heading level={headingLevel} size={5} id={headingId}>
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
