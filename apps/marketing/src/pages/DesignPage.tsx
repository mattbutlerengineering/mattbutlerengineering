import { Link, useParams } from "react-router";
import { Heading, Text } from "@mattbutlerengineering/rialto";
import { SafeMarkdown } from "../components/safe-markdown.js";
import { designHead, type DesignDoc } from "../data/design-doc.js";
import { DESIGNS } from "../data/designs.js";
import { useRouteMetaOverride } from "../utils/route-meta.js";
import { NOT_FOUND_ROUTE } from "../utils/route-meta-data.js";
import { NotFoundPage } from "./NotFoundPage.js";
import { notFoundCopy } from "./not-found-copy.js";
import styles from "./Designs.module.css";

const BLOB_URL = "https://github.com/mattbutlerengineering/mattbutlerengineering/blob/main";

function SourceNote({ design }: { readonly design: DesignDoc }) {
  return (
    <Text className={styles.note}>
      Written from{" "}
      {design.source === null ? (
        design.origin
      ) : (
        <a href={`${BLOB_URL}/${design.source}`} className={styles.sourceLink}>
          {design.source}
        </a>
      )}
    </Text>
  );
}

export function DesignPage() {
  const { slug } = useParams();
  const design = DESIGNS.find((candidate) => candidate.slug === slug);

  useRouteMetaOverride(
    design
      ? designHead(design)
      : {
          title: notFoundCopy().documentTitle,
          description: NOT_FOUND_ROUTE.description,
          indexable: false,
        }
  );

  if (!design) return <NotFoundPage />;

  return (
    <article className={styles.container}>
      <Link to="/designs" className={styles.back} viewTransition>
        All designs
      </Link>
      <Heading level={1} className={styles.heading}>
        {design.title}
      </Heading>
      <Text className={styles.summary}>{design.summary}</Text>
      {design.sections.map((section) => (
        <section key={section.heading} className={styles.section}>
          <Heading level={2} className={styles.sectionHeading}>
            {section.heading}
          </Heading>
          <SafeMarkdown source={section.body} />
        </section>
      ))}
      <SourceNote design={design} />
    </article>
  );
}
