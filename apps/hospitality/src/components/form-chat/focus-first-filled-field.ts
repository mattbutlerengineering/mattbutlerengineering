/** Moves focus to the first field marked as filled from chat, and brings it into view. */
export function focusFirstFilledField(reducedMotion: boolean): void {
  const mark = document.querySelector<HTMLElement>("[data-filled-from-chat]");
  if (!mark) return;
  // The wrapper takes focus, not the control: rialto's Autocomplete opens its list when focused
  // with text in it, which would cover the form the owner came to review. The next Tab enters it.
  mark.focus({ preventScroll: true });
  mark.scrollIntoView?.({ block: "center", behavior: reducedMotion ? "auto" : "smooth" });
}
