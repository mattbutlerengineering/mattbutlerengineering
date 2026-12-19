import {
  forwardRef,
  useId,
  useState,
  type FieldsetHTMLAttributes,
  type KeyboardEvent,
} from "react";
import { cn } from "../../utils/class-composer";
import { useRialtoLocale } from "../../i18n/RialtoLocaleProvider";
import { useMotionPreset } from "../../providers/useMotionPreset";
import styles from "./ChoiceCard.module.css";

/** One listed answer the agent offers to a clarifying question. */
export interface ChoiceOption {
  /** Stable id of the answer, returned in `ChoiceAnswer.values`. */
  value: string;
  /** What the person reads, and what is sent as their turn. */
  label: string;
}

/** What the person chose. `text` is the answer in words, ready to send as a chat turn. */
export interface ChoiceAnswer {
  /** Values of the listed options chosen, in the order offered. */
  values: string[];
  /** What they typed under Other, when they used it. */
  other?: string;
  text: string;
}

/**
 * Props for ChoiceCard, one clarifying question with listed answers, an optional Other
 * field and Skip. Ask one question at a time; the answer goes back as the next user turn.
 *
 * @example
 * <ChoiceCard
 *   prompt="Which service?"
 *   options={[{ value: "lunch", label: "Lunch" }, { value: "dinner", label: "Dinner" }]}
 *   allowOther
 *   onAnswer={(a) => send(a.text)}
 *   onSkip={() => send("Skip")}
 * />
 * @keyboard Tab - Moves to the answers, the Other field, Send answer and Skip
 * @keyboard ArrowUp - Moves to the previous answer (single choice)
 * @keyboard ArrowDown - Moves to the next answer (single choice)
 * @keyboard Space - Toggles the focused answer (multiple choice)
 * @keyboard Enter - Sends the answer from the Other field
 */
export interface ChoiceCardProps extends FieldsetHTMLAttributes<HTMLFieldSetElement> {
  /** The question. Names the group for assistive tech. */
  prompt: string;
  options: readonly ChoiceOption[];
  /** Allow more than one answer (checkboxes instead of radios). */
  multi?: boolean;
  /** Add an Other option with a text field. */
  allowOther?: boolean;
  /** `value` of the option the agent recommends: listed first, with a Recommended tag. */
  recommended?: string;
  /** One line on why it is recommended, shown with that option. */
  recommendedReason?: string;
  onAnswer: (answer: ChoiceAnswer) => void;
  onSkip: () => void;
}

export const ChoiceCard = forwardRef<HTMLFieldSetElement, ChoiceCardProps>(function ChoiceCard(
  {
    prompt,
    options,
    multi = false,
    allowOther = false,
    recommended,
    recommendedReason,
    onAnswer,
    onSkip,
    className,
    ...rest
  },
  ref
) {
  const { messages: t } = useRialtoLocale();
  const { reduced } = useMotionPreset();
  const name = useId();
  const [chosen, setChosen] = useState<readonly string[]>([]);
  const [otherOn, setOtherOn] = useState(false);
  const [otherText, setOtherText] = useState("");

  const shown = options.some((o) => o.value === recommended)
    ? [
        ...options.filter((o) => o.value === recommended),
        ...options.filter((o) => o.value !== recommended),
      ]
    : options;

  const other = otherText.trim();
  const canSend = chosen.length > 0 || (otherOn && other !== "");

  const toggle = (value: string) =>
    setChosen((current) =>
      multi
        ? current.includes(value)
          ? current.filter((v) => v !== value)
          : [...current, value]
        : [value]
    );

  const send = () => {
    if (!canSend) return;
    const values = options.filter((o) => chosen.includes(o.value));
    const labels = values.map((o) => o.label);
    const withOther = otherOn && other !== "";
    onAnswer({
      values: values.map((o) => o.value),
      ...(withOther ? { other } : {}),
      text: [...labels, ...(withOther ? [other] : [])].join(", "),
    });
  };

  const onOtherKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
    e.preventDefault();
    send();
  };

  const type = multi ? "checkbox" : "radio";

  return (
    <fieldset ref={ref} className={cn(styles.card, !reduced && styles.enter, className)} {...rest}>
      <legend className={styles.prompt}>{prompt}</legend>
      {multi && <p className={styles.hint}>{t.choiceMultiHint}</p>}
      <div className={styles.options}>
        {shown.map((option) => (
          <label key={option.value} className={styles.option}>
            <input
              className={styles.input}
              type={type}
              name={name}
              checked={chosen.includes(option.value)}
              onChange={() => {
                toggle(option.value);
                if (!multi) setOtherOn(false);
              }}
            />
            <span>
              {option.label}
              {option.value === recommended && (
                <>
                  {" "}
                  <span className={styles.tag}>{t.choiceRecommended}</span>
                  {recommendedReason && <span className={styles.reason}>{recommendedReason}</span>}
                </>
              )}
            </span>
          </label>
        ))}
        {allowOther && (
          <label className={styles.option}>
            <input
              className={styles.input}
              type={type}
              name={name}
              checked={otherOn}
              onChange={() => {
                if (multi) setOtherOn((on) => !on);
                else {
                  setChosen([]);
                  setOtherOn(true);
                }
              }}
            />
            <span>{t.choiceOther}</span>
          </label>
        )}
      </div>
      {allowOther && otherOn && (
        <input
          type="text"
          className={styles.otherField}
          aria-label={t.choiceOtherInput}
          value={otherText}
          onChange={(e) => setOtherText(e.target.value)}
          onKeyDown={onOtherKeyDown}
        />
      )}
      <div className={styles.actions}>
        <button type="button" className={styles.send} disabled={!canSend} onClick={send}>
          {t.choiceSend}
        </button>
        <button type="button" className={styles.skip} onClick={onSkip}>
          {t.choiceSkip}
        </button>
      </div>
    </fieldset>
  );
});

ChoiceCard.displayName = "ChoiceCard";
