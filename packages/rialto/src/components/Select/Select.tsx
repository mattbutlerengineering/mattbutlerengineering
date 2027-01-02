import {
  forwardRef,
  useCallback,
  useMemo,
  useRef,
  useState,
  useEffect,
  useLayoutEffect,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { motion, AnimatePresence } from "framer-motion";
import { useMotionPreset, useStaticReducedMotion } from "../../providers/useMotionPreset";
import { Lock } from "lucide-react";
import { cn } from "../../utils/class-composer";
import { DisabledTooltip } from "../DisabledTooltip/DisabledTooltip";
import { useCombobox } from "../../hooks/useCombobox";
import { useField } from "../../hooks/useField";
import styles from "./Select.module.css";
import { useRialtoLocale } from "../../i18n/RialtoLocaleProvider";

/* ── Types ───────────────────────────────────── */

/**
 * Describes a single option inside a `Select` dropdown.
 */
export interface SelectOption {
  value: string;
  /**
   * What the option renders. A string, or any node (e.g. an endonym wrapped in
   * `<span lang>`).
   */
  label: ReactNode;
  /**
   * Plain-text form of `label` used by type-ahead. Derived from `label` when it
   * is a string; a node `label` with no `textValue` is skipped by type-ahead.
   */
  textValue?: string;
  disabled?: boolean;
}

/**
 * Custom dropdown select with keyboard navigation, animated open/close, and option highlighting.
 * Renders a combobox trigger button and an animated listbox — not a native `<select>`.
 * Works controlled (`value` + `onChange`) or uncontrolled (`defaultValue`, or neither).
 *
 * Requires an accessible name: pass `label` (renders a visible `<label>`) or,
 * for a visually-hidden name, `aria-label`/`aria-labelledby`. A lint rule
 * (`mbe-local/require-accessible-field-label`) enforces this at CI time.
 *
 * Not for: long lists that need typing to filter (use Combobox).
 * @example
 * <Select
 *   label="Country"
 *   options={[{ value: "us", label: "United States" }, { value: "ca", label: "Canada" }]}
 *   value={country}
 *   onChange={setCountry}
 * />
 * <Select aria-label="Country" options={countryOptions} value={country} onChange={setCountry} />
 * <Select label="Country" options={countryOptions} defaultValue="us" />
 * @invalid `defaultValue` with `value`: `value` wins.
 * @keyboard Enter / Space / ArrowDown / ArrowUp - Opens the list
 * @keyboard ArrowDown / ArrowUp - Moves through the options
 * @keyboard Home / End - Moves to the first or last option
 * @keyboard Enter / Space - Picks the highlighted option
 * @keyboard Escape - Closes the list
 * @keyboard Tab - Closes the list and moves on
 * @keyboard Printable characters - Jump to the matching option
 * @invalid `disabledReason` without `disabled`: it is ignored.
 */
export interface SelectProps {
  options: SelectOption[];
  /** Controlled selected value. Omit for uncontrolled use. */
  value?: string;
  /** Initial selected value when uncontrolled. Ignored when `value` is set. */
  defaultValue?: string;
  onChange?: (value: string) => void;
  placeholder?: string;
  label?: string;
  hint?: string;
  error?: boolean;
  required?: boolean;
  id?: string;
  /** When true and not required, shows "(optional)" after the label */
  showOptional?: boolean;
  disabled?: boolean;
  /** Explains why the select is disabled. Shown in a tooltip; requires `disabled` to be true. */
  disabledReason?: string;
  className?: string;
  /** Accessible name for the trigger when no visible `label` is rendered. */
  "aria-label"?: string;
  /** References the id of an external element that labels the trigger. */
  "aria-labelledby"?: string;
  /** Control height: `sm` 32px, `md` 40px (default), `lg` 48px (ADR-107). */
  size?: "sm" | "md" | "lg";
}

/** Gap between trigger and list, px. */
const LIST_GAP = 4;
/** Minimum clearance kept between the list and the viewport edge, px. */
const VIEWPORT_MARGIN = 8;
/** Matches `max-height` of `.dropdown` in Select.module.css. */
const LIST_MAX_HEIGHT = 240;

/* ── Component ───────────────────────────────── */
export const Select = forwardRef<HTMLDivElement, SelectProps>(
  (
    {
      options,
      value,
      defaultValue,
      onChange,
      placeholder: placeholderProp,
      label,
      hint,
      error,
      required,
      id,
      showOptional: showOptionalProp,
      disabled,
      disabledReason,
      className,
      "aria-label": ariaLabel,
      "aria-labelledby": ariaLabelledBy,
      size = "md",
    },
    ref
  ) => {
    const { messages } = useRialtoLocale();
    const placeholder = placeholderProp ?? messages.selectPlaceholder;
    const field = useField({ id, hint, error, required, showOptional: showOptionalProp });
    const triggerId = `${field.id}-trigger`;
    const listboxId = `${field.id}-listbox`;
    const optionId = (index: number) => `${field.id}-option-${index}`;

    const wrapperRef = useRef<HTMLDivElement>(null);
    const triggerRef = useRef<HTMLButtonElement>(null);
    const listRef = useRef<HTMLDivElement>(null);
    const motionPreset = useMotionPreset();
    const shouldReduceMotion = motionPreset.reduced;
    const useStatic = useStaticReducedMotion(shouldReduceMotion);

    const comboboxItems = useMemo(
      () =>
        options.map(
          ({ value: optionValue, label: optionLabel, textValue, disabled: isDisabled }) => ({
            value: optionValue,
            label: textValue ?? (typeof optionLabel === "string" ? optionLabel : ""),
            disabled: isDisabled,
          })
        ),
      [options]
    );

    // Omitting `value` is uncontrolled, matching Combobox and the form demos.
    // Without this fallback a pick called `onChange` (a no-op when omitted)
    // while the trigger stayed on the placeholder.
    const [internalValue, setInternalValue] = useState(defaultValue ?? "");
    const selectedValue = value ?? internalValue;

    const handleSelect = useCallback(
      (next: string) => {
        if (value === undefined) setInternalValue(next);
        onChange?.(next);
      },
      [value, onChange]
    );

    const { open, focusedIndex, toggle, select, setFocusedIndex, handleKeyDown } = useCombobox({
      items: comboboxItems,
      value: selectedValue,
      onSelect: handleSelect,
      containerRef: wrapperRef,
      extraContainerRefs: [listRef],
      onRequestTriggerFocus: () => triggerRef.current?.focus(),
    });

    const selectedOption = options.find((o) => o.value === selectedValue);

    // Scroll focused option into view
    useEffect(() => {
      if (!open || focusedIndex < 0) return;
      const list = listRef.current;
      if (!list) return;
      const el = list.children[focusedIndex] as HTMLElement | undefined;
      el?.scrollIntoView({ block: "nearest" });
    }, [open, focusedIndex]);

    // Position the portaled dropdown against the trigger's viewport rect.
    // Imperative DOM mutation (not React state) — mirrors the scrollIntoView
    // effect above rather than syncing derived state through setState.
    useLayoutEffect(() => {
      if (!open) return;
      const trigger = triggerRef.current;
      const list = listRef.current;
      if (!trigger || !list) return;

      const updatePosition = () => {
        const rect = trigger.getBoundingClientRect();
        // Width first: long labels wrap at the trigger's width, which sets scrollHeight.
        list.style.position = "fixed";
        list.style.left = `${rect.left}px`;
        list.style.width = `${rect.width}px`;

        const below = window.innerHeight - rect.bottom - LIST_GAP - VIEWPORT_MARGIN;
        const above = rect.top - LIST_GAP - VIEWPORT_MARGIN;
        const natural = Math.min(list.scrollHeight, LIST_MAX_HEIGHT);
        // Open downward unless the list does not fit there and there is more room above.
        const flip = natural > below && above > below;
        const available = Math.max(flip ? above : below, 0);

        list.style.top = flip ? "" : `${rect.bottom + LIST_GAP}px`;
        list.style.bottom = flip ? `${window.innerHeight - rect.top + LIST_GAP}px` : "";
        list.style.maxHeight = `${Math.min(LIST_MAX_HEIGHT, available)}px`;
      };

      updatePosition();
      window.addEventListener("resize", updatePosition);
      window.addEventListener("scroll", updatePosition, true);
      return () => {
        window.removeEventListener("resize", updatePosition);
        window.removeEventListener("scroll", updatePosition, true);
      };
    }, [open]);

    const mergeRef = (node: HTMLDivElement | null) => {
      wrapperRef.current = node;
      if (typeof ref === "function") ref(node);
      else if (ref) ref.current = node;
    };

    const optionNodes = options.map((option, index) => (
      <div
        key={option.value}
        id={optionId(index)}
        className={styles.option}
        role="option"
        tabIndex={-1}
        aria-selected={option.value === selectedValue}
        aria-disabled={option.disabled || undefined}
        data-selected={option.value === selectedValue}
        data-focused={index === focusedIndex}
        data-disabled={option.disabled || undefined}
        onClick={option.disabled ? undefined : () => select(option.value)}
        onKeyDown={handleKeyDown}
        onMouseEnter={() => setFocusedIndex(index)}
      >
        <svg
          className={styles.check}
          width="14"
          height="14"
          viewBox="0 0 14 14"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M2.5 7.5l3 3 6-7" />
        </svg>
        {option.label}
      </div>
    ));

    const listboxPortal = useStatic ? (
      open ? (
        <div
          ref={listRef}
          id={listboxId}
          className={styles.dropdown}
          role="listbox"
          aria-label={label ?? ariaLabel}
          aria-labelledby={label ? undefined : ariaLabelledBy}
        >
          {optionNodes}
        </div>
      ) : null
    ) : (
      <AnimatePresence>
        {open && (
          <motion.div
            ref={listRef}
            id={listboxId}
            className={styles.dropdown}
            role="listbox"
            aria-label={label ?? ariaLabel}
            aria-labelledby={label ? undefined : ariaLabelledBy}
            initial={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, scaleY: 0.95, y: -4 }}
            animate={{ opacity: 1, scaleY: 1, y: 0 }}
            exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, scaleY: 0.95, y: -4 }}
            transition={motionPreset.springGentle}
          >
            {optionNodes}
          </motion.div>
        )}
      </AnimatePresence>
    );

    return (
      <div ref={mergeRef} className={cn(styles.wrapper, error && styles.error, className)}>
        {label && (
          <label htmlFor={triggerId} className={styles.label}>
            {label}
            {field.requiredMarker}
            {field.showOptional && <span className={styles.optional}> {messages.optional}</span>}
          </label>
        )}
        <DisabledTooltip disabled={disabled} disabledReason={disabledReason}>
          <button
            ref={triggerRef}
            id={triggerId}
            onKeyDown={disabled ? undefined : handleKeyDown}
            data-rialto-group-control="select"
            className={cn(styles.trigger, size !== "md" && styles[size])}
            type="button"
            role="combobox"
            aria-label={ariaLabel}
            aria-labelledby={ariaLabelledBy}
            aria-expanded={open}
            aria-controls={listboxId}
            aria-haspopup="listbox"
            aria-activedescendant={open && focusedIndex >= 0 ? optionId(focusedIndex) : undefined}
            aria-disabled={disabled || undefined}
            aria-invalid={error ? true : undefined}
            aria-required={required || undefined}
            aria-describedby={field.controlProps["aria-describedby"]}
            data-open={open}
            onClick={disabled ? (e) => e.preventDefault() : () => toggle()}
          >
            <span className={cn(styles.triggerText, !selectedOption && styles.placeholder)}>
              {selectedOption?.label ?? placeholder}
            </span>
            {disabled && disabledReason && (
              <Lock size={12} aria-hidden className={styles.lockIcon} />
            )}
            {useStatic ? (
              <svg
                className={styles.chevron}
                width="12"
                height="12"
                viewBox="0 0 12 12"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                aria-hidden="true"
                style={open ? { transform: "rotate(180deg)" } : undefined}
              >
                <path d="M2.5 4.5l3.5 3.5 3.5-3.5" />
              </svg>
            ) : (
              <motion.svg
                className={styles.chevron}
                width="12"
                height="12"
                viewBox="0 0 12 12"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                aria-hidden="true"
                animate={{ rotate: open ? 180 : 0 }}
                transition={motionPreset.springGentle}
              >
                <path d="M2.5 4.5l3.5 3.5 3.5-3.5" />
              </motion.svg>
            )}
          </button>
        </DisabledTooltip>

        {createPortal(listboxPortal, document.body)}

        {hint &&
          (error ? (
            <span key="error" {...field.errorProps} className={styles.hint}>
              {hint}
            </span>
          ) : (
            <span key="hint" {...field.descriptionProps} className={styles.hint}>
              {hint}
            </span>
          ))}
      </div>
    );
  }
);

Select.displayName = "Select";
