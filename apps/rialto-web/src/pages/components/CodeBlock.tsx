import styles from "./CodeBlock.module.css";

export interface CodeBlockProps {
  /** The code, shown verbatim. */
  children: string;
  /** What the sample is, for screen readers. Default "Code sample". */
  label?: string;
}

/**
 * A scrollable code sample. A wide sample scrolls sideways, so the box takes
 * keyboard focus (axe: scrollable-region-focusable) and is a named group so a
 * screen reader says what it landed on.
 */
export function CodeBlock({ children, label = "Code sample" }: CodeBlockProps) {
  return (
    // A scrollable region must be focusable so keyboard users can scroll it.
    // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
    <div role="group" aria-label={label} tabIndex={0} className={styles.block}>
      <pre className={styles.code}>{children}</pre>
    </div>
  );
}

CodeBlock.displayName = "CodeBlock";
