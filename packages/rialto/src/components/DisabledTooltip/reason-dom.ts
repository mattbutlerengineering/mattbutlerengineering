/** DOM reads and writes behind ReasonTarget. Writes are safe to repeat. */

const CONTROLS = "a[href], button, input, select, textarea, [tabindex]";

export function findFocusableControl(root: HTMLElement): HTMLElement | undefined {
  // A link beside a natively disabled control (terms in a label) is not that control.
  const hasDisabledControl = root.querySelector(":disabled") !== null;
  return Array.from(root.querySelectorAll<HTMLElement>(CONTROLS)).find(
    (el) => el.tabIndex >= 0 && !el.matches(":disabled") && !(hasDisabledControl && el.matches("a"))
  );
}

function visibleText(el: Element): string {
  const copy = el.cloneNode(true) as Element;
  copy.querySelectorAll('[aria-hidden="true"]').forEach((hidden) => hidden.remove());
  return (copy.textContent ?? "").replace(/\s+/g, " ").trim();
}

function joinText(elements: (Element | null)[]): string {
  return elements
    .filter((el): el is Element => el !== null && el.closest('[aria-hidden="true"]') === null)
    .map(visibleText)
    .filter(Boolean)
    .join(" ");
}

/** The name of the wrapped control, or "" when it has none. */
function controlName(root: HTMLElement): string {
  // A labelled group (PinInput) names the field better than its first cell, and
  // a field better than the stepper buttons beside it.
  const control =
    root.querySelector('[role="group"][aria-labelledby]') ??
    root.querySelector("input, select, textarea") ??
    root.querySelector("button, a[href]");
  if (!control) return "";

  const ids = control.getAttribute("aria-labelledby")?.split(" ") ?? [];
  const labels = (control as HTMLInputElement).labels;
  return (
    joinText(ids.map((id) => root.ownerDocument.getElementById(id))) ||
    control.getAttribute("aria-label") ||
    joinText(Array.from(labels ?? [])) ||
    (control.matches("button, a") ? visibleText(control) : "")
  );
}

function describedByIds(el: HTMLElement): string[] {
  return (el.getAttribute("aria-describedby") ?? "").split(" ").filter(Boolean);
}

export function addDescription(el: HTMLElement, id: string): void {
  const ids = describedByIds(el);
  if (!ids.includes(id)) el.setAttribute("aria-describedby", [...ids, id].join(" "));
}

export function removeDescription(el: HTMLElement, id: string): void {
  const rest = describedByIds(el).filter((other) => other !== id);
  if (rest.length > 0) el.setAttribute("aria-describedby", rest.join(" "));
  else el.removeAttribute("aria-describedby");
}

/**
 * Makes `target` the tab stop, named by the control and described by the reason.
 * Never removes `tabindex` on the way: Chromium would drop focus to the body.
 */
export function setTabStop(target: HTMLElement, reasonId: string): void {
  target.setAttribute("tabindex", "0");
  target.setAttribute("role", "group");
  const name = controlName(target);
  if (name) {
    target.removeAttribute("aria-labelledby");
    target.setAttribute("aria-label", name);
    target.setAttribute("aria-describedby", reasonId);
  } else {
    target.removeAttribute("aria-label");
    target.removeAttribute("aria-describedby");
    target.setAttribute("aria-labelledby", reasonId);
  }
}

export function clearTabStop(target: HTMLElement): void {
  ["tabindex", "role", "aria-label", "aria-labelledby", "aria-describedby"].forEach((name) =>
    target.removeAttribute(name)
  );
}
