import {
  forwardRef,
  useState,
  useRef,
  useCallback,
  useId,
  useEffect,
  useMemo,
  type InputHTMLAttributes,
} from "react";
import { createPortal } from "react-dom";
import { motion, AnimatePresence } from "framer-motion";
import { Lock } from "lucide-react";
import { useMotionPreset } from "../../providers/useMotionPreset";
import { cn } from "../../utils/class-composer";
import { searchText } from "../../utils/search-text";
import { useCombobox } from "../../hooks/useCombobox";
import { useFloatingPortal } from "../../hooks/useFloatingPortal";
import { useLayerFloating, placeListbox } from "../../hooks/useLayerFloating";
import { DisabledTooltip } from "../DisabledTooltip/DisabledTooltip";
import styles from "./Autocomplete.module.css";
import { useRialtoLocale } from "../../i18n/RialtoLocaleProvider";
import { VisuallyHidden } from "../VisuallyHidden";

/**
 * One suggestion offered by `Autocomplete`: a stored value and its label.
 */
export interface AutocompleteOption {
  value: string;
  label: string;
}

/**
 * A text field that suggests matches while typing and also accepts free text.
 *
 * Not for: values that must come from the list (use Combobox or Select).
 * @keyboard ArrowDown / ArrowUp - Opens the suggestions, then moves through them, wrapping
 * @keyboard Enter - Picks the highlighted suggestion
 * @keyboard Escape - Closes the suggestions
 * @keyboard Tab - Closes the suggestions and moves on
 * @keyboard focus - Stays on the text field; the highlight is announced through it
 * @invalid `showOptional` with `required`: only the required mark shows.
 */
export interface AutocompleteProps extends Omit<
  InputHTMLAttributes<HTMLInputElement>,
  "size" | "onChange" | "onSelect"
> {
  label?: string;
  hint?: string;
  /** When true, applies error styling, sets `aria-invalid`, and renders `hint` as an alert. */
  error?: boolean;
  options: AutocompleteOption[];
  value?: string;
  onChange?: (value: string) => void;
  onSelect?: (option: AutocompleteOption) => void;
  /** Text shown when no options match */
  emptyText?: string;
  /** Explains why the field is disabled. Shown in a tooltip; requires `disabled` to be true. */
  disabledReason?: string;
  showOptional?: boolean;
}

export const Autocomplete = forwardRef<HTMLInputElement, AutocompleteProps>(
  (
    {
      label,
      hint,
      error,
      options,
      value: controlledValue,
      defaultValue,
      onChange,
      onSelect,
      emptyText: emptyTextProp,
      showOptional,
      className,
      id,
      required,
      disabled,
      disabledReason,
      placeholder,
      "aria-label": ariaLabel,
      "aria-describedby": ariaDescribedBy,
      onKeyDown,
      onFocus,
      ...props
    },
    ref
  ) => {
    const { messages } = useRialtoLocale();
    const autoId = useId();
    const emptyText = emptyTextProp ?? messages.noOptions;
    const inputId = id ?? autoId;
    const listboxId = `${inputId}-listbox`;
    const { precision, reduced: shouldReduceMotion } = useMotionPreset();

    const [internalValue, setInternalValue] = useState(() => String(defaultValue ?? ""));
    const inputValue = controlledValue ?? internalValue;

    const wrapperRef = useRef<HTMLDivElement>(null);
    const inputRef = useRef<HTMLInputElement | null>(null);
    const containerRef = useRef<HTMLDivElement>(null);
    const listRef = useRef<HTMLUListElement>(null);

    const filtered = useMemo(
      () => options.filter((opt) => searchText(opt.label).includes(searchText(inputValue))),
      [options, inputValue]
    );

    // Map AutocompleteOption[] to ComboboxItem[] for the hook.
    // Autocomplete options are never disabled, so we pass them as-is.
    const comboboxItems = filtered;

    const setInputValue = useCallback(
      (val: string) => {
        if (controlledValue === undefined) setInternalValue(val);
        onChange?.(val);
      },
      [controlledValue, onChange]
    );

    const handleSelectOption = useCallback(
      (option: AutocompleteOption) => {
        setInputValue(option.label);
        onSelect?.(option);
        inputRef.current?.focus();
      },
      [setInputValue, onSelect]
    );

    const handleCommit = useCallback(
      (optionValue: string) => {
        const option = filtered.find((o) => o.value === optionValue);
        if (option) handleSelectOption(option);
      },
      [filtered, handleSelectOption]
    );

    const { open, focusedIndex, openWithFocus, close, setFocusedIndex, handleKeyDown } =
      useCombobox({
        items: comboboxItems,
        containerRef: wrapperRef,
        extraContainerRefs: [listRef],
        inputMode: "input",
        wrap: true,
        onSelect: handleCommit,
      });

    const handleInputChange = useCallback(
      (e: React.ChangeEvent<HTMLInputElement>) => {
        setInputValue(e.target.value);
        openWithFocus();
      },
      [setInputValue, openWithFocus]
    );

    // Scroll active option into view
    useEffect(() => {
      if (focusedIndex < 0) return;
      const activeEl = listRef.current?.querySelector(`[data-option-index="${focusedIndex}"]`);
      activeEl?.scrollIntoView({ block: "nearest" });
    }, [focusedIndex]);

    // Same viewport placement as Combobox: flip, cap, and follow scroll, including
    // outside a dialog. Portaled so a transformed ancestor cannot shift it.
    const { portalTarget, dir } = useFloatingPortal(wrapperRef);
    useLayerFloating(open, containerRef, listRef, placeListbox);

    // Only reference an option that is actually rendered: the listbox is
    // unmounted when closed, and the "No results" row has no id.
    const activeOptionId =
      open && focusedIndex >= 0 && focusedIndex < filtered.length
        ? `${inputId}-option-${focusedIndex}`
        : undefined;
    const hintId = hint ? `${inputId}-hint` : undefined;
    const labelId = label ? `${inputId}-label` : undefined;
    const describedBy = [ariaDescribedBy, hintId].filter(Boolean).join(" ") || undefined;
    const liveMessage = open ? messages.resultsAvailable(filtered.length) : "";

    const listbox = (
      <AnimatePresence>
        {open && (
          <motion.ul
            ref={listRef}
            id={listboxId}
            role="listbox"
            aria-labelledby={labelId}
            aria-label={labelId ? undefined : ariaLabel}
            dir={dir}
            className={cn(styles.dropdown, styles.floating)}
            initial={shouldReduceMotion ? false : { opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={shouldReduceMotion ? undefined : { opacity: 0, y: -4 }}
            transition={precision}
          >
            {filtered.length === 0 ? (
              <li className={styles.empty} role="option" aria-selected={false} aria-disabled>
                {emptyText}
              </li>
            ) : (
              filtered.map((option, index) => (
                <li
                  key={option.value}
                  id={`${inputId}-option-${index}`}
                  role="option"
                  aria-selected={focusedIndex === index}
                  data-option-index={index}
                  className={cn(styles.option, focusedIndex === index && styles.optionActive)}
                  onMouseDown={(e) => {
                    e.preventDefault(); // keep focus on input
                    handleSelectOption(option);
                    close();
                  }}
                  onMouseEnter={() => setFocusedIndex(index)}
                >
                  {option.label}
                </li>
              ))
            )}
          </motion.ul>
        )}
      </AnimatePresence>
    );

    return (
      <DisabledTooltip disabled={disabled} disabledReason={disabledReason}>
        <div ref={wrapperRef} className={cn(styles.wrapper, error && styles.error, className)}>
          {label && (
            <label id={labelId} htmlFor={inputId} className={styles.label}>
              {label}
              {required && (
                <span className={styles.required} aria-hidden="true">
                  {" "}
                  *
                </span>
              )}
              {showOptional && !required && (
                <span className={styles.optional}> {messages.optional}</span>
              )}
            </label>
          )}

          <div ref={containerRef} className={styles.inputContainer}>
            <span className={styles.searchIcon} aria-hidden>
              <svg
                width="16"
                height="16"
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
              >
                <circle cx="7" cy="7" r="4.5" />
                <path d="M10.5 10.5L14 14" />
              </svg>
            </span>
            <input
              ref={(node) => {
                inputRef.current = node;
                if (typeof ref === "function") ref(node);
                else if (ref) ref.current = node;
              }}
              id={inputId}
              className={styles.input}
              role="combobox"
              aria-expanded={open}
              aria-controls={listboxId}
              aria-activedescendant={activeOptionId}
              aria-autocomplete="list"
              aria-invalid={error ? true : undefined}
              aria-label={ariaLabel}
              aria-describedby={describedBy}
              autoComplete="off"
              value={inputValue}
              placeholder={placeholder}
              required={required}
              disabled={disabled}
              {...props}
              // After the spread, so a caller's handler adds to these instead of replacing them.
              onChange={handleInputChange}
              onKeyDown={(e) => {
                onKeyDown?.(e);
                if (!e.defaultPrevented) handleKeyDown(e);
              }}
              onFocus={(e) => {
                onFocus?.(e);
                if (inputValue) openWithFocus();
              }}
            />
            {disabled && disabledReason && (
              <Lock size={12} aria-hidden className={styles.lockIcon} />
            )}
          </div>

          {portalTarget ? createPortal(listbox, portalTarget) : listbox}

          <VisuallyHidden role="status" aria-live="polite" aria-atomic="true">
            {liveMessage}
          </VisuallyHidden>

          {hint &&
            (error ? (
              <span key="error" id={hintId} role="alert" aria-atomic="true" className={styles.hint}>
                {hint}
              </span>
            ) : (
              <span key="hint" id={hintId} className={styles.hint}>
                {hint}
              </span>
            ))}
        </div>
      </DisabledTooltip>
    );
  }
);

Autocomplete.displayName = "Autocomplete";
