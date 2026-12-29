import {
  forwardRef,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { createPortal } from "react-dom";
import { motion, AnimatePresence } from "framer-motion";
import { Lock, X } from "lucide-react";
import { useMotionPreset } from "../../providers/useMotionPreset";
import { cn } from "../../utils/class-composer";
import { searchText } from "../../utils/search-text";
import { useCombobox } from "../../hooks/useCombobox";
import { useField } from "../../hooks/useField";
import { useFloatingPortal } from "../../hooks/useFloatingPortal";
import { useLayerFloating, placeListbox } from "../../hooks/useLayerFloating";
import { DisabledTooltip } from "../DisabledTooltip/DisabledTooltip";
import styles from "./Combobox.module.css";
import { useRialtoLocale } from "../../i18n/RialtoLocaleProvider";

/* ── Types ───────────────────────────────────── */

/**
 * A single selectable option. `value` is the stable identity, `label` is the
 * display text and type-ahead target, and `disabled` options are skipped.
 */
export interface ComboboxOption {
  value: string;
  label: string;
  disabled?: boolean;
}

/**
 * Combobox — an editable, filterable listbox built on the shared `useCombobox`
 * state machine. Supports single selection (Autocomplete-style) and multiple
 * selection with removable chips, plus async loading and empty states that are
 * announced through a polite live region.
 *
 * Not for: free text that need not match an option (use Autocomplete).
 * @example Single select
 * <Combobox label="Fruit" options={fruits} value={value} onChange={setValue} />
 *
 * @example Multi select
 * <Combobox
 *   label="Toppings"
 *   multiple
 *   options={toppings}
 *   values={values}
 *   onValuesChange={setValues}
 * />
 * @keyboard ArrowDown / ArrowUp - Opens the list, then moves through it
 * @keyboard Home / End - Moves to the first or last option while open
 * @keyboard Enter - Picks the highlighted option while open
 * @keyboard Escape - Closes the list and drops the typed query
 * @keyboard Backspace - With multiple and an empty query, removes the last selection
 * @keyboard Tab - Closes the list and moves on
 * @keyboard focus - Stays on the text field
 * @invalid `value` or `onChange` with `multiple`: ignored; use `values` and `onValuesChange`.
 * @invalid `values` or `onValuesChange` without `multiple`: ignored; use `value` and `onChange`.
 */
export interface ComboboxProps {
  options: ComboboxOption[];
  label?: string;
  hint?: string;
  /** Marks the field invalid (aria-invalid) and wires the error into the field chrome. */
  error?: boolean;
  required?: boolean;
  /** When true and not required, shows "(optional)" after the label. */
  showOptional?: boolean;
  placeholder?: string;
  disabled?: boolean;
  /** Explains why the combobox is disabled. Shown in a tooltip; requires `disabled` to be true. */
  disabledReason?: string;
  className?: string;
  id?: string;
  /** Enables multiple selection with removable chips. */
  multiple?: boolean;
  /** Selected value (single mode, controlled). */
  value?: string;
  /** Fires with the chosen value (single mode). */
  onChange?: (value: string) => void;
  /** Selected values (multi mode, controlled). */
  values?: string[];
  /** Fires with the next selection array (multi mode). */
  onValuesChange?: (values: string[]) => void;
  /** Search text (controlled). Provide with `onInputChange` for async filtering. */
  inputValue?: string;
  /** Fires whenever the search text changes. */
  onInputChange?: (value: string) => void;
  /**
   * When true, options are filtered internally by a case-insensitive label
   * substring match. Set to false for async/server-side filtering where the
   * consumer supplies already-filtered `options`. Defaults to true.
   */
  filter?: boolean;
  /** Shows a loading row in the listbox and announces it. */
  loading?: boolean;
  /** Text shown (and announced) while `loading`. */
  loadingText?: string;
  /** Text shown when no options match. */
  emptyText?: string;
  /** Accessible name when no visible `label` is rendered; applied to both the combobox input and its listbox popup. */
  "aria-label"?: string;
}

/* ── Chip subcomponent ───────────────────────── */

interface ComboboxChipProps {
  label: string;
  disabled?: boolean;
  onRemove: () => void;
}

function ComboboxChip({ label, disabled, onRemove }: ComboboxChipProps) {
  const { messages } = useRialtoLocale();
  return (
    <span className={styles.chip}>
      <span className={styles.chipLabel}>{label}</span>
      <button
        type="button"
        className={styles.chipRemove}
        aria-label={messages.removeItem(label)}
        disabled={disabled}
        tabIndex={-1}
        onClick={(e) => {
          e.stopPropagation();
          onRemove();
        }}
      >
        <X size={12} aria-hidden />
      </button>
    </span>
  );
}

/* ── Helpers ─────────────────────────────────── */

const CheckIcon = () => (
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
);

/** Builds the polite live-region announcement for the current listbox state. */
function announce(
  open: boolean,
  loading: boolean,
  loadingText: string,
  count: number,
  emptyText: string,
  resultsAvailable: (count: number) => string
): string {
  if (!open) return "";
  if (loading) return loadingText;
  if (count === 0) return emptyText;
  return resultsAvailable(count);
}

/* ── Component ───────────────────────────────── */

export const Combobox = forwardRef<HTMLInputElement, ComboboxProps>(
  (
    {
      options,
      label,
      hint,
      error,
      required,
      showOptional,
      placeholder,
      disabled,
      disabledReason,
      className,
      id,
      multiple = false,
      value,
      onChange,
      values,
      onValuesChange,
      inputValue,
      onInputChange,
      filter = true,
      loading = false,
      loadingText: loadingTextProp,
      emptyText: emptyTextProp,
      "aria-label": ariaLabel,
    },
    ref
  ) => {
    const { messages } = useRialtoLocale();
    const loadingText = loadingTextProp ?? messages.loadingEllipsis;
    const emptyText = emptyTextProp ?? messages.noOptions;
    const field = useField({ id, hint, error, required, showOptional });
    const listboxId = `${field.id}-listbox`;
    const liveId = `${field.id}-live`;
    const optionId = (index: number) => `${field.id}-option-${index}`;

    const wrapperRef = useRef<HTMLDivElement>(null);
    const inputRef = useRef<HTMLInputElement | null>(null);
    const controlRef = useRef<HTMLDivElement>(null);
    const listRef = useRef<HTMLUListElement>(null);
    const { precision, reduced: shouldReduceMotion } = useMotionPreset();

    // ── Selection state (controlled or internal) ──
    const [internalValue, setInternalValue] = useState("");
    const [internalValues, setInternalValues] = useState<string[]>([]);
    const selectedValue = value ?? internalValue;
    const selectedValues = values ?? internalValues;

    // With `filter={false}`, `options` holds only the current results, so the
    // labels of picked values are remembered for when they drop out of them.
    const [keptLabels, setKeptLabels] = useState<ReadonlyMap<string, string>>(new Map());
    const keepLabels = useCallback((found: ComboboxOption[]) => {
      setKeptLabels((prev) => new Map([...prev, ...found.map((o) => [o.value, o.label] as const)]));
    }, []);
    const picked = multiple ? selectedValues : [selectedValue];
    // First match per value only, as `labelOf` reads it: a value listed twice
    // under two labels would otherwise re-store forever.
    const unkept = filter
      ? []
      : picked.flatMap((v) => {
          const found = options.find((o) => o.value === v);
          return found && keptLabels.get(v) !== found.label ? [found] : [];
        });
    if (unkept.length > 0) keepLabels(unkept);
    const labelOf = useCallback(
      (v: string) =>
        options.find((o) => o.value === v)?.label ?? (filter ? undefined : keptLabels.get(v)),
      [options, filter, keptLabels]
    );

    // ── Search text (controlled or internal) ──
    const [internalQuery, setInternalQuery] = useState<string | null>(null);
    const query = inputValue ?? internalQuery ?? "";

    // Options visible in the listbox: filtered by label unless async filtering.
    const visible = useMemo(
      () =>
        filter && query
          ? options.filter((o) => searchText(o.label).includes(searchText(query)))
          : options,
      [filter, query, options]
    );

    // Input mode opens with nothing pre-highlighted (ARIA APG combobox pattern):
    // aria-activedescendant is only set once the user navigates with the arrows.
    const {
      open,
      focusedIndex,
      openWithFocus: openList,
      close,
      setFocusedIndex,
      handleKeyDown: onListKeyDown,
    } = useCombobox({
      items: visible,
      containerRef: wrapperRef,
      extraContainerRefs: [listRef],
      inputMode: "input",
    });

    const setQuery = useCallback(
      (next: string) => {
        if (inputValue === undefined) setInternalQuery(next);
        onInputChange?.(next);
      },
      [inputValue, onInputChange]
    );

    // No free-text mode: the field shows the selected option's label (or is
    // empty). Text that was typed but never committed is discarded.
    const revertQuery = useCallback(() => {
      const next = multiple ? "" : (labelOf(selectedValue) ?? "");
      if (next !== query) setQuery(next);
    }, [multiple, labelOf, selectedValue, query, setQuery]);

    // Keep the single-select input in sync with a controlled value change.
    // Derived during render, not an effect, so the new label lands in the
    // same commit as the value change instead of a render behind it
    // (react-hooks/set-state-in-effect). State, not a ref, tracks what was
    // last synced: a ref can't be read during render (react-hooks/refs).
    const [syncedValue, setSyncedValue] = useState<string | null>(null);
    const [syncedLabel, setSyncedLabel] = useState<string>("");
    if (!multiple && inputValue === undefined) {
      const currentLabel = labelOf(selectedValue) ?? "";
      if (syncedValue !== selectedValue || (!open && syncedLabel !== currentLabel)) {
        setSyncedValue(selectedValue);
        setSyncedLabel(currentLabel);
        setInternalQuery(currentLabel);
      }
    }

    const commitValues = useCallback(
      (next: string[]) => {
        if (values === undefined) setInternalValues(next);
        onValuesChange?.(next);
      },
      [values, onValuesChange]
    );

    const handleSelect = useCallback(
      (option: ComboboxOption) => {
        if (option.disabled) return;
        // Kept here too: the pick can replace `options` before the next render.
        keepLabels([option]);
        if (multiple) {
          const has = selectedValues.includes(option.value);
          commitValues(
            has
              ? selectedValues.filter((v) => v !== option.value)
              : [...selectedValues, option.value]
          );
          setQuery("");
          setFocusedIndex(-1);
          inputRef.current?.focus();
        } else {
          if (value === undefined) setInternalValue(option.value);
          onChange?.(option.value);
          setQuery(option.label);
          close();
          inputRef.current?.focus();
        }
      },
      [
        multiple,
        selectedValues,
        commitValues,
        value,
        onChange,
        setQuery,
        close,
        setFocusedIndex,
        keepLabels,
      ]
    );

    const removeValue = useCallback(
      (v: string) => commitValues(selectedValues.filter((x) => x !== v)),
      [commitValues, selectedValues]
    );

    const handleInputChange = useCallback(
      (e: React.ChangeEvent<HTMLInputElement>) => {
        setQuery(e.target.value);
        openList();
      },
      [setQuery, openList]
    );

    const handleKeyDown = useCallback(
      (e: KeyboardEvent<HTMLInputElement>) => {
        // Keys that drive an IME composition (Enter confirms a candidate) are not ours.
        if (e.nativeEvent.isComposing) return;
        if (e.key === "Backspace" && multiple && query === "" && selectedValues.length > 0) {
          removeValue(selectedValues[selectedValues.length - 1] as string);
          return;
        }
        if (e.key === "Escape") revertQuery();
        if (open && e.key === "Enter") {
          e.preventDefault();
          const opt = focusedIndex >= 0 ? visible[focusedIndex] : undefined;
          if (opt) {
            handleSelect(opt);
            return;
          }
          // Nothing matches: drop the typed text instead of keeping free text.
          if (!loading && visible.length === 0) {
            revertQuery();
            close();
          }
          return;
        }
        if (open && (e.key === "Home" || e.key === "End")) {
          e.preventDefault();
          const enabled = visible.flatMap((o, i) => (o.disabled ? [] : [i]));
          const target = e.key === "Home" ? enabled[0] : enabled[enabled.length - 1];
          if (target !== undefined) setFocusedIndex(target);
          return;
        }
        // Up/Down, Escape and Tab (close) are the hook's input-mode contract.
        onListKeyDown(e);
      },
      [
        multiple,
        query,
        selectedValues,
        removeValue,
        open,
        onListKeyDown,
        setFocusedIndex,
        visible,
        focusedIndex,
        handleSelect,
        revertQuery,
        loading,
        close,
      ]
    );

    // Scroll the focused option into view.
    useEffect(() => {
      if (!open || focusedIndex < 0) return;
      const el = listRef.current?.querySelector(`[data-option-index="${focusedIndex}"]`);
      el?.scrollIntoView({ block: "nearest" });
    }, [open, focusedIndex]);

    // Viewport-fixed from the control's rect: flips above a field that is near
    // the bottom of the scrollport, caps to the room that is left, and follows
    // scroll. The control (not the input) is the anchor so wrapped chips count.
    const { portalTarget, dir } = useFloatingPortal(wrapperRef);
    useLayerFloating(open, controlRef, listRef, placeListbox);

    const setInputRef = (node: HTMLInputElement | null) => {
      inputRef.current = node;
      if (typeof ref === "function") ref(node);
      else if (ref) ref.current = node;
    };

    const activeOptionId = open && focusedIndex >= 0 ? optionId(focusedIndex) : undefined;
    const chips = multiple
      ? selectedValues.flatMap((value) => {
          const label = labelOf(value);
          return label === undefined ? [] : [{ value, label }];
        })
      : [];
    const showEmpty = open && !loading && visible.length === 0;
    const liveMessage = announce(
      open,
      loading,
      loadingText,
      visible.length,
      emptyText,
      messages.resultsAvailable
    );

    const popupLabel = label ?? ariaLabel ?? placeholder;

    const listbox = (
      <AnimatePresence>
        {open && (
          <motion.ul
            ref={listRef}
            id={listboxId}
            role="listbox"
            aria-label={popupLabel}
            aria-multiselectable={multiple || undefined}
            dir={dir}
            className={cn(styles.dropdown, styles.floating)}
            initial={shouldReduceMotion ? false : { opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={shouldReduceMotion ? undefined : { opacity: 0, y: -4 }}
            transition={precision}
          >
            {loading ? (
              <li className={styles.status} role="option" aria-selected={false} aria-disabled>
                <span className={styles.spinner} aria-hidden />
                {loadingText}
              </li>
            ) : showEmpty ? (
              <li className={styles.status} role="option" aria-selected={false} aria-disabled>
                {emptyText}
              </li>
            ) : (
              visible.map((option, index) => {
                const isSelected = multiple
                  ? selectedValues.includes(option.value)
                  : option.value === selectedValue;
                return (
                  <li
                    key={option.value}
                    id={optionId(index)}
                    role="option"
                    aria-selected={isSelected}
                    aria-disabled={option.disabled || undefined}
                    data-option-index={index}
                    data-selected={isSelected || undefined}
                    data-disabled={option.disabled || undefined}
                    className={cn(styles.option, focusedIndex === index && styles.optionActive)}
                    onMouseDown={(e) => {
                      e.preventDefault(); // keep focus on the input
                      handleSelect(option);
                    }}
                    onMouseEnter={() => setFocusedIndex(index)}
                  >
                    <CheckIcon />
                    {option.label}
                  </li>
                );
              })
            )}
          </motion.ul>
        )}
      </AnimatePresence>
    );

    return (
      <DisabledTooltip disabled={disabled} disabledReason={disabledReason}>
        <div ref={wrapperRef} className={cn(styles.wrapper, className)}>
          {label && (
            <label htmlFor={field.id} className={styles.label}>
              {label}
              {field.showRequired && (
                <span className={styles.required} aria-hidden="true">
                  {" "}
                  *
                </span>
              )}
              {field.showOptional && <span className={styles.optional}> {messages.optional}</span>}
            </label>
          )}

          <div
            ref={controlRef}
            className={styles.control}
            data-open={open}
            data-disabled={disabled || undefined}
          >
            {chips.map((opt) => (
              <ComboboxChip
                key={opt.value}
                label={opt.label}
                disabled={disabled}
                onRemove={() => removeValue(opt.value)}
              />
            ))}
            <input
              ref={setInputRef}
              id={field.id}
              className={styles.input}
              role="combobox"
              aria-label={ariaLabel}
              aria-expanded={open}
              aria-controls={listboxId}
              aria-activedescendant={activeOptionId}
              aria-autocomplete="list"
              aria-haspopup="listbox"
              aria-required={field.controlProps.required}
              aria-invalid={field.controlProps["aria-invalid"]}
              aria-describedby={field.controlProps["aria-describedby"]}
              autoComplete="off"
              disabled={disabled}
              value={query}
              placeholder={chips.length === 0 ? placeholder : undefined}
              onChange={handleInputChange}
              onKeyDown={handleKeyDown}
              onBlur={revertQuery}
              onFocus={() => !open && openList()}
            />
            {disabled && disabledReason && (
              <Lock size={12} aria-hidden className={styles.lockIcon} />
            )}
          </div>

          {portalTarget ? createPortal(listbox, portalTarget) : listbox}

          <div id={liveId} className={styles.srOnly} role="status" aria-live="polite">
            {liveMessage}
          </div>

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
      </DisabledTooltip>
    );
  }
);

Combobox.displayName = "Combobox";
