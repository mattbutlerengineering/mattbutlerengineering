import {
  forwardRef,
  useState,
  useRef,
  useCallback,
  type ReactNode,
  type KeyboardEvent,
} from "react";
import { Collapsible } from "../Collapsible/Collapsible";
import { cn } from "../../utils/class-composer";
import styles from "./Accordion.module.css";

/* ── Types ───────────────────────────────────── */
/**
 * Descriptor for a single panel within an {@link Accordion}.
 *
 * @example
 * const item: AccordionItem = {
 *   id: "faq-1",
 *   title: "What is Rialto?",
 *   content: <Text>A premium design system.</Text>,
 * };
 */
export interface AccordionItem {
  id: string;
  title: string;
  content: ReactNode;
  disabled?: boolean;
}

/**
 * Grouped set of collapsible panels where one or many can be expanded at a time.
 *
 * By default only a single panel is open; set `multiple` to allow several.
 * Each panel delegates to {@link Collapsible} for animation and accessibility.
 *
 * @example
 * <Accordion
 *   items={[
 *     { id: "a", title: "Section A", content: <Text>Alpha</Text> },
 *     { id: "b", title: "Section B", content: <Text>Bravo</Text> },
 *   ]}
 *   defaultOpen={["a"]}
 * />
 * @keyboard Enter / Space - Opens or closes the focused section
 * @keyboard ArrowDown / ArrowUp - Moves to the next or previous section header, wrapping
 * @keyboard Home / End - Moves to the first or last section header
 */
export interface AccordionProps {
  items: AccordionItem[];
  /** Allow multiple items open at once */
  multiple?: boolean;
  defaultOpen?: string[];
  /** Controlled list of open item `id`s. Omit to let `Accordion` manage state via `defaultOpen`. */
  openIds?: string[];
  /** Called with the next list of open item `id`s when a section is toggled. */
  onOpenChange?: (openIds: string[]) => void;
  /** Heading level for triggers — provides document structure for screen readers (default h3) */
  headingLevel?: "h2" | "h3" | "h4" | "h5" | "h6";
  className?: string;
}

/* ── Component ───────────────────────────────── */
export const Accordion = forwardRef<HTMLDivElement, AccordionProps>(
  (
    {
      items,
      multiple = false,
      defaultOpen = [],
      openIds: openIdsProp,
      onOpenChange,
      headingLevel = "h3",
      className,
    },
    ref
  ) => {
    const [uncontrolledOpenIds, setUncontrolledOpenIds] = useState<Set<string>>(
      () => new Set(defaultOpen)
    );
    const isControlled = openIdsProp !== undefined;
    const openIds = isControlled ? new Set(openIdsProp) : uncontrolledOpenIds;
    const containerRef = useRef<HTMLDivElement | null>(null);

    const toggle = (id: string) => {
      const next = new Set(multiple ? openIds : []);
      if (openIds.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      if (!isControlled) {
        setUncontrolledOpenIds(next);
      }
      onOpenChange?.(Array.from(next));
    };

    const handleKeyDown = useCallback((e: KeyboardEvent) => {
      const container = containerRef.current;
      if (!container) return;

      const allTriggers = Array.from(
        container.querySelectorAll<HTMLButtonElement>("button[aria-expanded]")
      );
      const currentIndex = allTriggers.indexOf(e.target as HTMLButtonElement);
      if (currentIndex === -1) return;

      const isEnabled = (btn: HTMLButtonElement) =>
        !btn.disabled && btn.getAttribute("aria-disabled") !== "true";

      let target: HTMLButtonElement | undefined;
      switch (e.key) {
        case "ArrowDown":
        case "ArrowUp": {
          const step = e.key === "ArrowDown" ? 1 : -1;
          for (let i = 1; i <= allTriggers.length; i++) {
            const idx = (currentIndex + step * i + allTriggers.length) % allTriggers.length;
            const candidate = allTriggers[idx];
            if (candidate && isEnabled(candidate)) {
              target = candidate;
              break;
            }
          }
          break;
        }
        case "Home":
          target = allTriggers.find(isEnabled);
          break;
        case "End":
          target = [...allTriggers].reverse().find(isEnabled);
          break;
        default:
          return;
      }

      if (!target) return;
      e.preventDefault();
      target.focus();
    }, []);

    const setRefs = useCallback(
      (node: HTMLDivElement | null) => {
        containerRef.current = node;
        if (typeof ref === "function") ref(node);
        else if (ref) (ref as React.MutableRefObject<HTMLDivElement | null>).current = node;
      },
      [ref]
    );

    return (
      // eslint-disable-next-line jsx-a11y/no-static-element-interactions
      <div ref={setRefs} className={cn(styles.accordion, className)} onKeyDown={handleKeyDown}>
        {items.map((item) => (
          <Collapsible
            key={item.id}
            open={openIds.has(item.id)}
            onOpenChange={() => toggle(item.id)}
            trigger={item.title}
            disabled={item.disabled}
            headingTag={headingLevel}
            className={styles.item}
          >
            {item.content}
          </Collapsible>
        ))}
      </div>
    );
  }
);

Accordion.displayName = "Accordion";
