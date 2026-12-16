import { Card, Heading, Text } from "@mattbutlerengineering/rialto";
import { CASE_STUDY } from "../data/case-studies/chat-fills-forms.js";
import styles from "./WorkChatFillsFormsPage.module.css";

interface ProseProps {
  readonly heading: string;
  readonly paragraphs: readonly string[];
  readonly points?: readonly string[];
}

function Bullets({ items }: { readonly items: readonly string[] }) {
  return (
    <ul className={styles.list}>
      {items.map((item) => (
        <li key={item}>
          <Text>{item}</Text>
        </li>
      ))}
    </ul>
  );
}

function Prose({ heading, paragraphs, points }: ProseProps) {
  return (
    <section className={styles.section}>
      <Heading level={2}>{heading}</Heading>
      {paragraphs.map((paragraph) => (
        <Text key={paragraph} className={styles.paragraph}>
          {paragraph}
        </Text>
      ))}
      {points && <Bullets items={points} />}
    </section>
  );
}

export function WorkChatFillsFormsPage() {
  const { craft } = CASE_STUDY;
  const { caption, ...image } = CASE_STUDY.image;
  return (
    <article className={styles.container}>
      <Heading level={1} className={styles.title}>
        {CASE_STUDY.title}
      </Heading>
      <Text className={styles.summary}>{CASE_STUDY.summary}</Text>
      <dl className={styles.facts}>
        {CASE_STUDY.facts.map((fact) => (
          <div key={fact.label}>
            <dt>{fact.label}</dt>
            <dd>{fact.value}</dd>
          </div>
        ))}
      </dl>

      <figure className={styles.figure}>
        <img {...image} alt={image.alt} className={styles.image} />
        <figcaption>{caption}</figcaption>
      </figure>

      <Prose {...CASE_STUDY.problem} />
      <Prose {...CASE_STUDY.shaping} />
      <div className={styles.section}>
        <Bullets items={CASE_STUDY.cuts} />
      </div>
      <Prose {...CASE_STUDY.building} />

      <section className={styles.section}>
        <Heading level={2}>{craft.heading}</Heading>
        {craft.topics.map((topic) => (
          <Card key={topic.id} className={styles.topic}>
            <section aria-labelledby={`craft-${topic.id}`}>
              <Heading level={3} id={`craft-${topic.id}`}>
                {topic.heading}
              </Heading>
              {topic.paragraphs.map((paragraph) => (
                <Text key={paragraph} className={styles.paragraph}>
                  {paragraph}
                </Text>
              ))}
              <a className={styles.link} href={topic.guard.href}>
                {topic.guard.label}
              </a>
            </section>
          </Card>
        ))}
      </section>

      <Prose {...CASE_STUDY.status} />

      <nav aria-label="See it live" className={styles.links}>
        {CASE_STUDY.links.map((link) => (
          <a key={link.href} className={styles.link} href={link.href}>
            {link.label}
          </a>
        ))}
      </nav>
    </article>
  );
}
