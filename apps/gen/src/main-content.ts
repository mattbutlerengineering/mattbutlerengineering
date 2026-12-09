/**
 * Props for the element a "Skip to main content" link targets.
 *
 * `tabIndex={-1}` makes `<main>` programmatically focusable, so the browser
 * moves keyboard focus into the landmark when the skip link is activated.
 * The landmark stays out of the Tab order, so the first Tab on a fresh load
 * is still the skip link.
 *
 * Marketing, hospitality, and rialto already set this on their own shells.
 * Those shells are separate components, so the fix lives with each Gen
 * landmark that carries `id="main-content"`.
 */
export const mainContentProps = {
  id: "main-content",
  tabIndex: -1,
} as const;
