import { forwardRef, useId, type ReactNode } from "react";
import { CardHeader } from "./CardHeader.js";
import { FieldWidget } from "./FieldWidget.js";
import type { ChatRecordRef } from "./types.js";
import type { FieldDescriptor } from "./useChatStream.js";
import styles from "./ResourceCards.module.css";

export interface ResourceCardProps {
  title: string;
  fields: readonly FieldDescriptor[];
  /** Resource sticker shown beside the title. */
  icon?: ReactNode;
  /** The title's heading level, to follow the page's outline. Default 3. */
  headingLevel?: 2 | 3;
  /** Record identifier forwarded to `onHighlightRecord` while hovered or focused. */
  recordRef?: ChatRecordRef;
  /** Called on hover/focus with `recordRef`, and on leave/blur with `null`. */
  onHighlightRecord?: (ref: ChatRecordRef | null) => void;
}

/** A saved or looked-up resource in chat: its fields, read-only. */
export const ResourceCard = forwardRef<HTMLElement, ResourceCardProps>(function ResourceCard(
  { title, fields, icon, headingLevel, recordRef, onHighlightRecord },
  ref
) {
  const titleId = useId();
  const canHighlight = Boolean(onHighlightRecord && recordRef);
  return (
    <section
      ref={ref}
      className={styles.card}
      aria-labelledby={titleId}
      onMouseEnter={canHighlight ? () => onHighlightRecord!(recordRef!) : undefined}
      onMouseLeave={canHighlight ? () => onHighlightRecord!(null) : undefined}
      onFocus={canHighlight ? () => onHighlightRecord!(recordRef!) : undefined}
      onBlur={canHighlight ? () => onHighlightRecord!(null) : undefined}
    >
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
