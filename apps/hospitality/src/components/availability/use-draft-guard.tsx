import { use, useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { UNSAFE_DataRouterContext, useBlocker } from "react-router";
import { DiscardChangesDialog } from "./DiscardChangesDialog.js";

export interface DraftGuardOptions<T = void> {
  /** An unsaved draft exists. Omit it where an editor reports through `setDirty` instead. */
  readonly dirty?: boolean;
  /** Makes a move inside the surface (close, another day, another service) that may go ahead. */
  readonly onMove?: (next: T) => void;
  /**
   * Saves the draft. The leave-the-page prompt then offers Save; the route change goes ahead once
   * it resolves `true` and the draft stays when it resolves `false`.
   */
  readonly onSave?: () => Promise<boolean>;
  /** The date whose draft would be lost, which words the prompts' heading. */
  readonly date?: string | null;
  /** Heads the prompts for a draft that is not one day's. */
  readonly title?: string;
}

export interface DraftGuard<T = void> {
  readonly dirty: boolean;
  readonly setDirty: (dirty: boolean) => void;
  /** Makes the move now with no draft; otherwise holds it until the Manager answers. */
  readonly request: (next: T) => void;
  /** Makes the move without asking, with the draft gone: after a save. */
  readonly release: (next: T) => void;
  /** The prompts and the Back and tab-close cover. Render it once. */
  readonly element: ReactNode;
  /** A move is held. These three are for a surface that words its own question. */
  readonly asking: boolean;
  readonly discard: () => void;
  readonly keepEditing: () => void;
}

type LeaveProps = Pick<DraftGuardOptions, "date" | "title" | "onSave">;

/**
 * Prompts before an in-app route change throws the draft away. A router consults only the last
 * blocker registered, so this mounts only while a draft exists: a clean guard that registered
 * later would otherwise shadow a dirty one and let its edits go without asking.
 */
function RouteBlocker({ date = null, title, onSave }: LeaveProps) {
  const { t } = useTranslation();
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) => currentLocation.pathname !== nextLocation.pathname
  );
  return (
    <DiscardChangesDialog
      open={blocker.state === "blocked"}
      date={date}
      {...(title ? { title } : {})}
      // Leaving the page loses every draft on it, which may be more than the one this guard names.
      description={t("availability.discard.leavePage")}
      onDiscard={() => blocker.proceed?.()}
      onKeepEditing={() => blocker.reset?.()}
      {...(onSave
        ? {
            onSave: () =>
              void onSave().then((saved) => (saved ? blocker.proceed?.() : blocker.reset?.())),
          }
        : {})}
    />
  );
}

/** Closing or reloading the tab, and, under the app's data router, moving to another page. */
function LeaveCover({ active, ...prompt }: LeaveProps & { readonly active: boolean }) {
  const inDataRouter = use(UNSAFE_DataRouterContext) !== null;

  useEffect(() => {
    if (!active) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [active]);

  return inDataRouter && active ? <RouteBlocker {...prompt} /> : null;
}

/**
 * Asks before an unsaved draft is thrown away (ux.md F2 step 6): by a move inside the surface,
 * by a route change (Back included) or by closing the tab. A surface that never renders `element`
 * gets the held move only, with no Back or tab-close cover.
 */
export function useDraftGuard<T = void>(options: DraftGuardOptions<T> = {}): DraftGuard<T> {
  const { onMove, onSave, date = null, title } = options;
  const [reported, setDirty] = useState(false);
  const [pending, setPending] = useState<{ readonly next: T } | null>(null);
  const dirty = options.dirty ?? reported;
  const asking = pending !== null;

  const release = (next: T) => {
    setDirty(false);
    setPending(null);
    onMove?.(next);
  };
  const discard = () => {
    if (pending) release(pending.next);
  };
  const keepEditing = () => setPending(null);

  return {
    dirty,
    setDirty,
    request: (next: T) => (dirty ? setPending({ next }) : onMove?.(next)),
    release,
    asking,
    discard,
    keepEditing,
    element: (
      <>
        {onMove && (
          <DiscardChangesDialog
            open={asking}
            date={date}
            {...(title ? { title } : {})}
            onDiscard={discard}
            onKeepEditing={keepEditing}
          />
        )}
        <LeaveCover active={dirty} date={date} title={title} onSave={onSave} />
      </>
    ),
  };
}
