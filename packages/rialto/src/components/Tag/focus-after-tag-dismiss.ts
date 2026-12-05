import { focusAfterRemoval } from "../../utils/focus-after-removal";

const CHIP = "[data-rialto-tag-chip]";
const DISMISS = "[data-rialto-tag-dismiss]";
const GROUP = "[data-rialto-tag-group]";

/** True when `parent` hosts a chip other than `node` (or other than the chip inside `node`). */
function hostsAnotherChip(parent: HTMLElement, node: HTMLElement): boolean {
  return Array.from(parent.children).some((child) => {
    if (child === node) return false;
    return child.matches(CHIP) || child.querySelector(CHIP) !== null;
  });
}

/**
 * The node that leaves with this chip. AnimatedTag and TagsInput wrap each
 * chip in a single-child motion node, so the wrapper — not the inner tag —
 * is the sibling of the other chips.
 */
function removableChip(chip: HTMLElement, group: HTMLElement | null): HTMLElement {
  let node = chip;
  while (node.parentElement) {
    const parent = node.parentElement;
    if (group && parent === group) return node;
    if (hostsAnotherChip(parent, node)) return node;
    const grand = parent.parentElement;
    const wrappedAlone =
      parent.childElementCount === 1 && grand !== null && hostsAnotherChip(grand, parent);
    if (!wrappedAlone) return node;
    node = parent;
  }
  return node;
}

function firstInDirection(
  chip: HTMLElement,
  candidates: HTMLElement[],
  flag: number
): HTMLElement | undefined {
  const ordered =
    flag === Node.DOCUMENT_POSITION_FOLLOWING ? candidates : [...candidates].reverse();
  return ordered.find((el) => (chip.compareDocumentPosition(el) & flag) === flag);
}

/**
 * Move focus off a dismiss button that is about to unmount.
 *
 * The next chip's remove button is the landing spot, then the previous one.
 * Inside a tag group with no chip left, focus stays on the group. A chip with
 * no group uses the same next-or-previous control rule as alerts. No-op when
 * focus is already elsewhere, so a dismiss fired from outside does not steal it.
 */
export function focusAfterTagDismiss(dismiss: HTMLElement): void {
  if (dismiss.ownerDocument.activeElement !== dismiss) return;

  const marker = dismiss.closest<HTMLElement>(CHIP);
  if (!marker) return;
  // Chips already leaving stay mounted until the exit animation ends. Marking
  // this one first keeps a later dismiss from landing on a chip that is going.
  marker.setAttribute("data-rialto-tag-dismissed", "");
  const group = marker.closest<HTMLElement>(GROUP);
  const chip = removableChip(marker, group);
  const scope = group ?? chip.parentElement;
  if (!scope) return;

  const others = Array.from(scope.querySelectorAll<HTMLElement>(DISMISS)).filter(
    (el) => !chip.contains(el) && !el.closest("[data-rialto-tag-dismissed]")
  );
  const following = firstInDirection(chip, others, Node.DOCUMENT_POSITION_FOLLOWING);
  if (following) {
    following.focus();
    return;
  }
  const preceding = firstInDirection(chip, others, Node.DOCUMENT_POSITION_PRECEDING);
  if (preceding) {
    preceding.focus();
    return;
  }

  if (group) {
    if (!group.hasAttribute("tabindex")) group.tabIndex = -1;
    group.focus();
    return;
  }
  focusAfterRemoval(marker);
}
