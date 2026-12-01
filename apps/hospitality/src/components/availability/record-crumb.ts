import { createContext, useContext, useEffect } from "react";

/**
 * The last breadcrumb of a record page, named after the record. The route cannot know the name
 * (it is an id in the address), so the page that loaded the record supplies it and the dashboard
 * shell, which draws the breadcrumbs, shows it.
 */
export interface RecordCrumb {
  readonly label: string | null;
  readonly setLabel: (label: string | null) => void;
}

export const RecordCrumbContext = createContext<RecordCrumb | null>(null);

/** Names this page's last crumb while it is mounted; `null` leaves the route's own label. */
export function useRecordCrumb(label: string | null): void {
  const ctx = useContext(RecordCrumbContext);
  const setLabel = ctx?.setLabel;
  useEffect(() => {
    if (!setLabel || label === null) return;
    setLabel(label);
    return () => setLabel(null);
  }, [setLabel, label]);
}
