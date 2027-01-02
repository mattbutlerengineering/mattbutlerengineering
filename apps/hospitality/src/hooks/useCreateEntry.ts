import { useCallback, useRef, useState } from "react";

/**
 * Open state for a list-page create overlay (ADR-107). The header Button holds
 * `triggerRef` so focus can return there on close when the page does not place it.
 */
export function useCreateEntry() {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const openCreate = useCallback(() => setOpen(true), []);
  const closeCreate = useCallback(() => setOpen(false), []);
  return { open, setOpen, openCreate, closeCreate, triggerRef };
}
