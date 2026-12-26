import { Link } from "react-router";
import { Heading, Text } from "@mattbutlerengineering/rialto";
import { DESIGNS } from "../data/designs.js";
import styles from "./Designs.module.css";

export function DesignsIndexPage() {
  return (
    <section className={styles.container}>
      <Heading level={1} className={styles.heading}>
        Designs
      </Heading>
      <Text className={styles.summary}>
        Technical designs in plain language: the problem, the approach, what was rejected and what a
        user should be able to do.
      </Text>
      {DESIGNS.length === 0 ? (
        <Text>No designs are published yet.</Text>
      ) : (
        <ul className={styles.entries}>
          {DESIGNS.map((design) => (
            <li key={design.slug}>
              <Link to={`/designs/${design.slug}`} className={styles.entryLink} viewTransition>
                {design.title}
              </Link>
              <Text className={styles.entrySummary}>{design.summary}</Text>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
