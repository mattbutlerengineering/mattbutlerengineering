import { forwardRef, useId, type ReactNode } from "react";
import { CardHeader } from "./CardHeader.js";
import { FieldWidget } from "./FieldWidget.js";
import type { FieldDescriptor } from "./useChatStream.js";
import styles from "./ResourceCards.module.css";

export interface ResourceCardProps {
  title: string;
  fields: readonly FieldDescriptor[];
  /** Resource sticker shown beside the title. */
  icon?: ReactNode;
  /** The title's heading level, to follow the page's outline. Default 3. */
  headingLevel?: 2 | 3;
}

/** A saved or looked-up resource in chat: its fields, read-only. */
export const ResourceCard = forwardRef<HTMLElement, ResourceCardProps>(function ResourceCard(
  { title, fields, icon, headingLevel },
  ref
) {
  const titleId = useId();
  return (
    <section ref={ref} className={styles.card} aria-labelledby={titleId}>
      <CardHeader titleId={titleId} title={title} icon={icon} headingLevel={headingLevel} />
      {fields.length > 0 && (
        <dl className={styles.fields}>
          {fields.map((descriptor) => (
            <FieldWidget key={descriptor.field} mode="read" descriptor={descriptor} />
          ))}
        </dl>
      )}
    </section>
  );
});

ResourceCard.displayName = "ResourceCard";
