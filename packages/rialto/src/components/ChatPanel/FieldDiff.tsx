import { Button } from "../Button/Button.js";
import { useRialtoLocale } from "../../i18n/RialtoLocaleProvider";
import { FieldReadValue } from "./FieldWidget.js";
import type { FieldDescriptor } from "./useChatStream.js";
import styles from "./FieldDiff.module.css";

/** Wire values are JSON, so structural equality is a JSON comparison. */
function sameValue(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** True when the descriptor carries a `previous` that differs from its proposed `value`. */
export function hasDiff(descriptor: FieldDescriptor): boolean {
  return descriptor.previous !== undefined && !sameValue(descriptor.previous, descriptor.value);
}

export interface FieldDiffProps {
  descriptor: FieldDescriptor;
  /** The value now in the form (the proposal with edits applied). */
  current: unknown;
  /** Puts `descriptor.previous` back as the field's value. */
  onRevert: () => void;
}

/**
 * Before and after for one field, with a Revert. The old and new values are
 * both text, each led by a visually hidden "was" or "now", so color is never
 * the only signal.
 */
export function FieldDiff({ descriptor, current, onRevert }: FieldDiffProps) {
  const { messages: t } = useRialtoLocale();
  const before = { ...descriptor, value: descriptor.previous };
  const after = { ...descriptor, value: current };
  const reverted = sameValue(current, descriptor.previous);
  return (
    <div className={styles.diff} role="group" aria-label={descriptor.label}>
      <span className={styles.label}>{descriptor.label}</span>
      <div className={styles.values}>
        <p className={`${styles.value} ${styles.was}`}>
          <span className={styles.srOnly}>{t.diffWas} </span>
          <FieldReadValue descriptor={before} />
        </p>
        <p className={`${styles.value} ${styles.now}`}>
          <span className={styles.srOnly}>{t.diffNow} </span>
          <FieldReadValue descriptor={after} />
        </p>
      </div>
      {/* aria-disabled, not disabled: a disabled button drops keyboard focus to <body>. */}
      <Button
        variant="ghost"
        size="sm"
        onClick={reverted ? undefined : onRevert}
        aria-disabled={reverted ? true : undefined}
        aria-label={t.diffRevertField(descriptor.label)}
      >
        {t.diffRevert}
      </Button>
    </div>
  );
}
