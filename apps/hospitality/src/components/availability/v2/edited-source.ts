import type { AvailabilityBlock } from "@mbe/types";

type Source = AvailabilityBlock["source"];

/** The parts of a saved rule its `source` turns on; `S` is `DateException`'s or a block's own. */
interface SavedRule<S extends Source> {
  readonly source: S;
  readonly startsOn: string;
  readonly expiresAt?: string | null;
}

/** What the edited rule covers now. */
interface EditedRule {
  readonly startsOn: string;
  /** `null` runs until reopened. */
  readonly endsOn: string | null;
  /** The edit turned it into another kind of rule, which Tonight can neither show nor end. */
  readonly kindChanged?: boolean;
}

/**
 * The `source` an edited rule is saved with. A Tonight change counts on its own night only,
 * whatever dates it carries, so one edited past that night becomes an ordinary rule: otherwise the
 * other dates would read as closed and still take bookings (#14834). One still on its night keeps
 * the time it ends, which Tonight shows.
 */
export function editedSource<S extends Source>(
  original: SavedRule<S> | undefined,
  edited: EditedRule
): { source: S | "manual"; expiresAt?: string } {
  if (!original) return { source: "manual" };
  if (original.source !== "tonight") return { source: original.source };
  const sameNight =
    edited.startsOn === original.startsOn &&
    edited.endsOn === original.startsOn &&
    !edited.kindChanged;
  if (!sameNight) return { source: "manual" };
  return {
    source: original.source,
    ...(original.expiresAt ? { expiresAt: original.expiresAt } : {}),
  };
}
