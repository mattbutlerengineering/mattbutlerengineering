import type { Locator } from "@playwright/test";

/**
 * Routes whose page header and search toolbar row are checked: every element in them must end
 * inside the page's content box, and `<main>` must not scroll sideways (#10283: on Guests the
 * result-count caption was pushed past the edge at 769 to 829px). Reservations and Admin are not
 * listed; only the controls beside their search field are checked.
 */
const PAGE_HEADER_ROUTES: ReadonlySet<string> = new Set(["guests"]);

/**
 * Both toolbar checks for one width, in a single browser round trip (#12721): the controls beside
 * the search field, then, on a page-header route, the header row. Returns one message per failure.
 *
 * The toolbar is the nearest ancestor of the input that is a flex or grid container with another child
 * (Reservations lays its toolbar out as a grid on a narrow page).
 * Beside the field, each other child is checked two ways: every button or radio inside it ends
 * inside the toolbar's content box, and nothing inside it is clipped by its own overflow (#10262:
 * the Admin status filter shrank from 190px to 110px under a 19rem search field and lost
 * "Unverified"). In the header, every element must end inside the header's content box, one row of
 * controls must not wrap onto a second, and `<main>` must not scroll sideways (#10283).
 */
export async function toolbarProblems(input: Locator, route: string): Promise<string[]> {
  const withHeader = PAGE_HEADER_ROUTES.has(route);
  return input.evaluate((el: HTMLInputElement, checkHeader: boolean) => {
    let toolbar: HTMLElement | null = el.parentElement;
    while (toolbar) {
      const hasOther = Array.from(toolbar.children).some((child) => !child.contains(el));
      if (hasOther && /flex|grid/.test(getComputedStyle(toolbar).display)) break;
      toolbar = toolbar.parentElement;
    }
    if (!toolbar) throw new Error("search field has no toolbar with a sibling control");
    const slack = 0.5; // sub-pixel layout rounding
    const name = (node: Element) => (node.textContent ?? "").trim().slice(0, 24) || node.tagName;
    const contentBox = (node: HTMLElement) => {
      const box = node.getBoundingClientRect();
      const style = getComputedStyle(node);
      const px = (property: string) => Number.parseFloat(style.getPropertyValue(property)) || 0;
      return {
        left: box.left + px("border-left-width") + px("padding-left"),
        right: box.right - px("border-right-width") - px("padding-right"),
      };
    };
    const failures: string[] = [];

    const { left, right } = contentBox(toolbar);
    for (const sibling of Array.from(toolbar.children)) {
      if (sibling.contains(el)) continue;
      // The sibling itself counts: Guests' "Add Guest" is a direct child of its toolbar, and
      // `querySelectorAll` never matches the element it is called on (#10283 review).
      const controls = [sibling, ...Array.from(sibling.querySelectorAll("*"))].filter((node) =>
        node.matches("button, [role=radio]")
      );
      for (const control of controls) {
        const rect = control.getBoundingClientRect();
        if (rect.right > right + slack || rect.left < left - slack) {
          failures.push(
            `"${name(control)}" spans ${rect.left.toFixed(1)}-${rect.right.toFixed(1)}px, toolbar content box ${left.toFixed(1)}-${right.toFixed(1)}px`
          );
        }
      }
      for (const node of [sibling, ...Array.from(sibling.querySelectorAll("*"))]) {
        // Buttons are checked like any other node: measured at 1px steps, "Add Guest" reports
        // 0px of excess at every width where it keeps its natural width, and 7px only where a
        // sibling's flex basis squeezes it (#10283).
        const overflowX = getComputedStyle(node).overflowX;
        if (overflowX !== "visible" && node.scrollWidth > node.clientWidth + 1) {
          failures.push(
            `"${name(node)}" clips its content: scrollWidth ${node.scrollWidth} > clientWidth ${node.clientWidth}`
          );
        }
      }
    }
    if (!checkHeader) return failures;

    const header = toolbar.parentElement;
    if (!header) throw new Error("search toolbar has no page header row");
    const headerBox = contentBox(header);
    // Every element in the header, not only its children: a control can overhang a container
    // that is itself inside the header (#10283: "Add Guest" ended 14px past it).
    // Only the page header and the search row: what follows the row (the table) is not in scope.
    const rows = Array.from(header.children);
    const nodes = rows
      .slice(0, rows.indexOf(toolbar) + 1)
      .flatMap((row) => [row, ...Array.from(row.querySelectorAll("*"))]);
    for (const node of nodes) {
      const rect = node.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) continue;
      if (rect.right > headerBox.right + slack || rect.left < headerBox.left - slack) {
        failures.push(
          `"${name(node)}" spans ${rect.left.toFixed(1)}-${rect.right.toFixed(1)}px, header content box ${headerBox.left.toFixed(1)}-${headerBox.right.toFixed(1)}px`
        );
      }
    }
    // The controls are one row of controls, or a column of them: wrapping onto a second row of
    // its own leaves dead space (#10283: 85px against 39px at 481 to 768px).
    // Outer heights: a child's own block margin makes its row taller without a second row.
    const kids = Array.from(toolbar.children).map((c) => {
      const margins = getComputedStyle(c);
      return (
        c.getBoundingClientRect().height +
        Number.parseFloat(margins.marginTop) +
        Number.parseFloat(margins.marginBottom)
      );
    });
    const tall = Math.max(...kids);
    const toolbarStyle = getComputedStyle(toolbar);
    const stacked = toolbarStyle.flexDirection.startsWith("column");
    const rowGap = Number.parseFloat(toolbarStyle.rowGap) || 0;
    const allowed = stacked ? kids.reduce((a, b) => a + b, 0) + rowGap * (kids.length - 1) : tall;
    const controlsHeight = toolbar.getBoundingClientRect().height;
    if (controlsHeight > allowed + 1) {
      failures.push(
        `controls are ${controlsHeight.toFixed(1)}px tall, one ${stacked ? "column" : "row"} is ${allowed.toFixed(1)}px`
      );
    }
    const main = document.querySelector("main");
    if (main && main.scrollWidth > main.clientWidth) {
      failures.push(
        `<main> scrolls sideways: scrollWidth ${main.scrollWidth} > clientWidth ${main.clientWidth}`
      );
    }
    return failures;
  }, withHeader);
}
