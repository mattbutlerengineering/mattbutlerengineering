import { useCallback, useEffect, useRef, useState } from "react";
import type { Spec } from "@json-render/react";
import { useGenStream } from "../hooks/useGenStream.js";
import { useSpecsApi } from "../hooks/useSpecsApi.js";
import { useApi } from "../hooks/useApi.js";
import { useSpecDiffHistory } from "../hooks/useSpecDiffHistory.js";
import { createRefinementPrompt } from "./createRefinementPrompt.js";
import { createErrorRecoveryPrompt } from "./createErrorRecoveryPrompt.js";
import { isTimeoutError, isTransportError } from "./classifyGenerationError.js";
import { normalizeGeneratedSpec } from "../lib/normalize-generated-spec.js";
import { usePlaygroundState } from "./usePlaygroundState.js";
import type { PlaygroundMode } from "./usePlaygroundState.js";
import { decodeSpec } from "../lib/spec.js";
import { specPath } from "../lib/spec-path.js";
import {
  ancestorChain,
  applySpecDiff,
  extractSubtree,
  spliceSubtree,
} from "../lib/spec-subtree.js";
import type { SpecError } from "../lib/spec-subtree.js";
import { validateSpecAgainstCatalog } from "../lib/validate-spec.js";
import { createSubtreeRefinementPrompt } from "./createSubtreeRefinementPrompt.js";
import { FAILED_REFINE_MARKER, isFailedRefinement, resolveEntry } from "../lib/entry-kind.js";
import {
  clearPendingPrompt,
  interruptedPromptNotice,
  readInterruptedPrompt,
  rememberPendingPrompt,
} from "../lib/pending-prompt.js";
import type { EntryKind, StoredSpec } from "../types.js";
import type { SpecDiff } from "../lib/spec-subtree.js";

/** Read a one-off URL param and remove it, so a reload or sign-in round-trip doesn't act again. */
function consumeParam(name: string): string | undefined {
  const params = new URLSearchParams(window.location.search);
  const value = params.get(name)?.trim();
  if (!value) return undefined;
  params.delete(name);
  const search = params.toString();
  window.history.replaceState(
    window.history.state,
    "",
    `${window.location.pathname}${search ? `?${search}` : ""}${window.location.hash}`
  );
  return value;
}

// A real, safely-renderable "empty" Spec — exactly what @json-render/react's
// own flatToTree([]) produces, and Renderer no-ops on it (`!spec.root`).
// Used as the placeholder for a failed attempt's spec: the `spec` column is
// NOT NULL, so this stands in for "no spec" without risking a render crash
// if the failed entry is ever selected from history.
const EMPTY_SPEC: Spec = { root: "", elements: {} };

// One shared instance: PromptBar re-seeds its textarea whenever the error's
// identity changes, so a fresh Error per render would wipe what the user types.
// A failed refine (whole-spec, or node refine whose retry runs as "recover") is
// marked so History never replays its bare instruction as a generation.
function isFailedRefineRun(kind: EntryKind, nodeRefine: unknown): boolean {
  return kind === "refine" || Boolean(nodeRefine);
}

const FAILED_ENTRY_ERROR = new Error("This generation failed");

const SPLICE_ERROR_MESSAGES: Record<SpecError, string> = {
  "unknown-key": "The selected component no longer exists in the spec.",
  "root-mismatch": "The regenerated subtree's root key does not match the selected component.",
  "key-collision": "The regenerated subtree reuses keys from elsewhere in the spec.",
};

/** A single-node refinement in flight: the spec it was made on and what was asked. */
interface NodeRefine {
  base: Spec;
  key: string;
  instruction: string;
  /** The saved entry the refined spec came from, null for an unsaved one. */
  parentId: string | null;
}

export interface PlaygroundSession {
  // Render mode + transient overlays (passed through from usePlaygroundState)
  mode: PlaygroundMode;
  isFullscreen: boolean;
  galleryOpen: boolean;
  shortcutsOpen: boolean;
  toggleFullscreen: () => void;
  openGallery: () => void;
  closeGallery: () => void;
  toggleGallery: () => void;
  openShortcuts: () => void;
  closeShortcuts: () => void;
  toggleShortcuts: () => void;
  exitRefinement: () => void;

  // History (from useSpecsApi)
  specs: StoredSpec[];
  isLoading: boolean;
  /** Set when the most recent history fetch failed. */
  historyError: Error | null;
  /** Re-runs the failed history fetch. */
  retryHistory: () => void;
  filter: "all" | "favorites";
  setFilter: (filter: "all" | "favorites") => void;

  // Streaming + derived display state (from useGenStream)
  isStreaming: boolean;
  error: Error | null;
  displaySpec: Spec | null;
  displayRawLines: string[];
  displayError: Error | null;
  /** Set only when viewing a non-streaming saved entry (for Share/Refine). */
  activeSpecId: string | null;
  /** `activeSpecId`, or null for a failed entry: it has no spec to share, refine or export. */
  actionableSpecId: string | null;
  /** The raw prompt behind the current displayError, so it can be restored
   *  into the prompt input for editing instead of being lost. */
  failedPrompt: string | null;
  /** Prompt restored after a refresh dropped an in-flight generation. */
  interruptedPrompt: string | null;

  // Session verbs — own transition choreography lives here, not in the caller.
  /** `fresh` starts a new UI even in refine mode, as a picked template does. */
  submit: (prompt: string, options?: { fresh?: boolean }) => void;
  refine: () => void;
  /** Regenerate only the subtree at `key`, splice it into the displayed spec, and save the result. */
  refineNode: (key: string, instruction: string) => void;
  replay: (id: string) => void;
  retry: () => void;
  /** False on a failed refinement picked from History: its prompt is only the edit instruction. */
  canRetry: boolean;
  selectHistory: (id: string) => void;
  toggleFavorite: (id: string) => void;
  deleteSpec: (id: string) => void;
  /** Revert / re-apply the latest node refinement of this session; never calls the model. */
  undo: () => void;
  redo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  /** The refinement most recently applied, undone or redone, for the before/after view. */
  lastChange: SpecDiff | null;
  reset: () => void;
  stop: () => void;
}

/**
 * Owns the gen playground's generation session: which spec is on screen,
 * streaming vs. reviewing history, and the submit/refine/replay/retry/
 * selectHistory transitions between those states.
 *
 * Composes useGenStream (streaming) + useSpecsApi (history) +
 * usePlaygroundState (render mode / overlays) and derives the display state
 * from their outputs at render time — no effects involved in the derivation.
 */
export interface UsePlaygroundSessionOptions {
  /**
   * Invoked when a generation (or refinement) stream completes, before the
   * result is auto-saved. Callers own how completion is surfaced (e.g. a
   * toast) — the hook itself stays UI-agnostic.
   */
  onGenerationComplete?: () => void;
  /** Invoked with a short message when the session wants to tell the user something. */
  onNotice?: (message: string) => void;
}

export function usePlaygroundSession(options?: UsePlaygroundSessionOptions): PlaygroundSession {
  const playgroundState = usePlaygroundState();
  const { mode, exitRefinement, enterRefinement } = playgroundState;

  const {
    specs,
    isLoading,
    error: historyError,
    fetchSpecs: retryHistory,
    saveSpec,
    toggleFavorite,
    deleteSpec,
  } = useSpecsApi();
  const [activeId, setActiveId] = useState<string | null>(null);
  const [filter, setFilter] = useState<"all" | "favorites">("all");
  // Track the most recently submitted prompt without triggering a re-render.
  // `promptRef` holds the user's text saved to history; `kindRef` its kind.
  const promptRef = useRef("");
  const kindRef = useRef<EntryKind>("generate");
  // The exact user-entered text (untagged), so a failure can restore it for
  // editing (`failedPrompt` below). State, not a ref — it's read during
  // render, and react-hooks/refs forbids reading ref.current at render time.
  const [rawPrompt, setRawPrompt] = useState("");
  // A node instruction is not a page prompt: the prompt bar must not offer it.
  const [isNodeInstruction, setIsNodeInstruction] = useState(false);
  // The spec being refined at submit-time, captured because useGenStream's
  // own send() resets its reactive `spec` to null at request start — so by
  // the time a refine attempt has failed, displaySpec is already gone and
  // retry() would otherwise lose the refinement context. Only relevant, and
  // only read, on the error-context retry path.
  const refineSpecRef = useRef<Spec | null>(null);

  // A node refine streams only a subtree, so the preview must keep showing the
  // spec it was made on — `pinnedSpec` overrides the stream-derived display
  // until the spliced result is saved (or the refine is abandoned). The ref
  // carries the same context into the stream callbacks and into retry().
  const [pinnedSpec, setPinnedSpec] = useState<Spec | null>(null);
  const [refineError, setRefineError] = useState<Error | null>(null);
  // Catalog-validation failure of a completed full generation (see onComplete).
  const [validationError, setValidationError] = useState<Error | null>(null);
  const nodeRefineRef = useRef<NodeRefine | null>(null);
  const savePendingRef = useRef(false);
  // Bumped whenever the user moves on, so a late save leaves the new view alone.
  const viewRef = useRef(0);
  const diffHistory = useSpecDiffHistory();
  const { push: pushDiff, clear: clearDiffs } = diffHistory;
  const [lastChange, setLastChange] = useState<SpecDiff | null>(null);
  const [interruptedPrompt] = useState(() => readInterruptedPrompt());
  // A history row picked while a generation is still streaming. The finished
  // run still saves, but it must not replace what the user is looking at.
  const [heldId, setHeldId] = useState<string | null>(null);
  const heldIdRef = useRef<string | null>(null);
  const noticedInterruptedRef = useRef(false);
  const client = useApi();
  // Set once the user moves on, so a slow shared-spec load can't replace what they're viewing.
  const movedOnRef = useRef(false);

  useEffect(() => {
    if (!interruptedPrompt || noticedInterruptedRef.current) return;
    noticedInterruptedRef.current = true;
    options?.onNotice?.(interruptedPromptNotice());
  }, [interruptedPrompt, options]);

  const { spec, isStreaming, error, rawLines, send, stop, clear } = useGenStream({
    api: "/api/gen/ui",
    onComplete: (completedSpec, completedRawLines) => {
      clearPendingPrompt();
      const nodeRefine = nodeRefineRef.current;
      let savedSpec = completedSpec;
      let refinement: SpecDiff | undefined;
      if (nodeRefine) {
        // Reject, never render, a subtree that can't be spliced or isn't in the catalog.
        const spliced = spliceSubtree(nodeRefine.base, nodeRefine.key, completedSpec);
        if (!spliced.ok) {
          setRefineError(new Error(SPLICE_ERROR_MESSAGES[spliced.error]));
          return;
        }
        const validation = validateSpecAgainstCatalog(spliced.spec);
        if (!validation.ok) {
          setRefineError(
            new Error(`The regenerated subtree is not valid Rialto: ${validation.message}`)
          );
          return;
        }
        savedSpec = spliced.spec;
        const before = extractSubtree(nodeRefine.base, nodeRefine.key);
        // A row picked mid-stream stays on screen: the refine is saved, but its
        // diff is not pushed onto the undo stack of a spec the user isn't viewing.
        const held = heldIdRef.current !== null;
        if (before) {
          refinement = {
            parentId: nodeRefine.parentId,
            path: nodeRefine.key,
            before,
            after: completedSpec,
          };
          if (!held) {
            pushDiff(refinement);
            setLastChange(refinement);
          }
        }
        nodeRefineRef.current = null;
        if (!held) setPinnedSpec(savedSpec);
      }
      if (!nodeRefine) {
        // A full generation is checked with the same validator as a refine.
        // Off-catalog elements would otherwise render as silent placeholders.
        // The streamed spec stays on screen (activeId stays null) next to the
        // error affordance, and the attempt is recorded as "failed" in history,
        // the same as a stream failure, rather than saved as a success.
        savedSpec = normalizeGeneratedSpec(completedSpec);
        const validation = validateSpecAgainstCatalog(savedSpec);
        if (!validation.ok) {
          setValidationError(
            new Error(`The generated UI is not valid Rialto: ${validation.message}`)
          );
          void saveSpec({
            prompt: promptRef.current,
            kind: "failed",
            spec: EMPTY_SPEC,
            rawLines: isFailedRefineRun(kindRef.current, nodeRefineRef.current)
              ? [FAILED_REFINE_MARKER]
              : [],
          }).catch((saveErr: unknown) => {
            console.error(
              "[usePlaygroundSession] Failed to record failed attempt in history:",
              saveErr
            );
          });
          return;
        }
      }
      options?.onGenerationComplete?.();
      // Undo/redo wait for the save: its late .then would otherwise overwrite them.
      savePendingRef.current = true;
      const view = viewRef.current;
      void saveSpec({
        prompt: promptRef.current,
        kind: kindRef.current,
        spec: savedSpec,
        rawLines: completedRawLines,
        refinement,
      })
        .then((stored) => {
          if (view !== viewRef.current) return;
          setActiveId((current) => (heldIdRef.current ? current : stored.id));
          setPinnedSpec(null);
        })
        .catch((saveErr: unknown) => {
          console.error("[usePlaygroundSession] Failed to save result to history:", saveErr);
          options?.onNotice?.("This result was not saved to History.");
        })
        .finally(() => {
          savePendingRef.current = false;
        });
    },
    // Record the failed attempt in the same history mechanism (kind
    // "failed") so a
    // failure -> success recovery is visible. Not selected as active —
    // that would null out displayError (see the derivation below) and hide
    // the error the user is meant to see and act on. Skipped for a
    // transport/HTTP failure (auth expired, network drop) — that's an
    // infrastructure hiccup, not a generation failure worth recording.
    // A refresh aborts the fetch with a network error. Clearing here erased
    // the stash before the next page could read it. The key stays until the
    // generation succeeds or the user stops it.
    onError: (err) => {
      if (!rawPrompt || (isTransportError(err) && !isTimeoutError(err))) return;
      void saveSpec({
        prompt: rawPrompt,
        kind: "failed",
        spec: EMPTY_SPEC,
        rawLines: isFailedRefineRun(kindRef.current, nodeRefineRef.current)
          ? [FAILED_REFINE_MARKER]
          : [],
      }).catch((saveErr: unknown) => {
        console.error(
          "[usePlaygroundSession] Failed to record failed attempt in history:",
          saveErr
        );
      });
    },
  });

  const activeEntry = activeId ? specs.find((s) => s.id === activeId) : undefined;
  const activeEntrySpec = activeEntry ? (decodeSpec(activeEntry.spec) ?? undefined) : undefined;
  // A failed entry holds only placeholders (EMPTY_SPEC, the failed-refine marker): show and export neither.
  const isFailedEntry = activeEntry?.kind === "failed";
  const activeEntryRawLines = (activeEntry?.rawLines ?? []).filter(
    (line) => line !== FAILED_REFINE_MARKER
  );

  const showingHeld = heldId !== null && activeId === heldId && activeEntrySpec !== undefined;
  const displaySpec =
    pinnedSpec ??
    (showingHeld
      ? activeEntrySpec
      : isStreaming
        ? spec
        : isFailedEntry
          ? null
          : (activeEntrySpec ?? spec));
  const displayRawLines = showingHeld
    ? activeEntryRawLines
    : isStreaming
      ? rawLines
      : activeEntryRawLines.length > 0
        ? activeEntryRawLines
        : rawLines;
  // useGenStream flips isStreaming to false in the same batch it sets error,
  // so gating on isStreaming here would mean the error is never visible —
  // only relevant while we're not looking at a previously saved entry.
  // A selected "failed" history entry has its own failure to show, distinct
  // from (and not cleared by) the live generation's error/refineError/
  // validationError above — otherwise it reads as an empty, not failed, spec.
  const displayError =
    activeId === null
      ? (refineError ?? validationError ?? error)
      : activeEntry?.kind === "failed"
        ? FAILED_ENTRY_ERROR
        : null;
  const canRetry = !activeEntry || !isFailedRefinement(activeEntry);
  const activeSpecId = heldId ?? (!isStreaming && activeId ? activeId : null);
  const actionableSpecId = isFailedEntry ? null : activeSpecId;
  // Only the live generation's failure restores rawPrompt; a selected history
  // entry's failure is unrelated to whatever was last typed.
  const failedPrompt = activeId === null && displayError && !isNodeInstruction ? rawPrompt : null;

  const clearNodeRefine = useCallback(() => {
    movedOnRef.current = true;
    viewRef.current += 1;
    nodeRefineRef.current = null;
    setPinnedSpec(null);
    setRefineError(null);
    setValidationError(null);
    // A new spec makes the old diffs meaningless: they were made on the previous one.
    clearDiffs();
    setLastChange(null);
  }, [clearDiffs]);

  const resetTo = useCallback(
    (id: string | null) => {
      clearNodeRefine();
      setActiveId(id);
      exitRefinement();
    },
    [exitRefinement, clearNodeRefine]
  );

  const submit = useCallback(
    (prompt: string, { fresh = false }: { fresh?: boolean } = {}) => {
      // send() ignores a request while one is in flight; abort the old one first
      // so it never completes under this prompt.
      if (isStreaming) stop();
      heldIdRef.current = null;
      setHeldId(null);
      rememberPendingPrompt(prompt);
      setRawPrompt(prompt);
      setIsNodeInstruction(false);
      clearNodeRefine();
      // A failed refine leaves no spec, or a partial one, on screen: refine its
      // base again. A pinned spec (undo, node refine) is newer than that run.
      const liveFailed = activeId === null && !pinnedSpec && Boolean(validationError ?? error);
      const base =
        (liveFailed ? refineSpecRef.current : null) ?? displaySpec ?? refineSpecRef.current;
      if (fresh) exitRefinement();
      if (!fresh && mode === "refine" && base) {
        refineSpecRef.current = base;
        const refinementPrompt = createRefinementPrompt(base, prompt);
        promptRef.current = prompt;
        kindRef.current = "refine";
        setActiveId(null);
        void send(refinementPrompt);
      } else {
        refineSpecRef.current = null;
        promptRef.current = prompt;
        kindRef.current = "generate";
        setActiveId(null);
        void send(prompt);
      }
    },
    [
      mode,
      displaySpec,
      activeId,
      pinnedSpec,
      error,
      validationError,
      isStreaming,
      send,
      stop,
      clearNodeRefine,
      exitRefinement,
    ]
  );

  const sendNodeRefine = useCallback(
    (
      base: Spec,
      key: string,
      instruction: string,
      parentId: string | null,
      recoveryError: Error | null = null
    ) => {
      const subtree = extractSubtree(base, key);
      if (!subtree) return;
      if (isStreaming) {
        clearPendingPrompt();
        stop();
      }
      heldIdRef.current = null;
      setHeldId(null);
      viewRef.current += 1;
      const ancestors = ancestorChain(base, key);
      const basePrompt = createSubtreeRefinementPrompt(subtree, ancestors, instruction);
      const promptToSend = recoveryError
        ? createErrorRecoveryPrompt(basePrompt, recoveryError.message)
        : basePrompt;
      setRawPrompt(instruction);
      setIsNodeInstruction(true);
      promptRef.current = instruction;
      kindRef.current = recoveryError ? "recover" : "refine";
      refineSpecRef.current = null;
      nodeRefineRef.current = { base, key, instruction, parentId };
      setPinnedSpec(base);
      setRefineError(null);
      setValidationError(null);
      setActiveId(null);
      void send(
        promptToSend,
        { subtree, ancestors },
        { target: { key, type: base.elements[key]?.type ?? "" } }
      );
    },
    [isStreaming, send, stop]
  );

  const refineNode = useCallback(
    (key: string, instruction: string) => {
      if (!displaySpec) return;
      sendNodeRefine(displaySpec, key, instruction, activeId);
    },
    [displaySpec, activeId, sendNodeRefine]
  );

  // Pre-load a deep-linked prompt (e.g. from the marketing site's playground
  // link: `/gen/?prompt=<text>`) by submitting it once on mount. Guarded by a
  // ref rather than an empty dependency array so it still fires exactly once
  // even though `submit` is recreated whenever `mode`/`displaySpec`/`send`
  // change. Absent or blank param -> no-op, identical to today's behavior.
  // `submit` itself calls setState, so — like useSpecsApi's mount-fetch above
  // it — the call is deferred to a microtask to avoid a synchronous setState
  // inside the effect body (react-hooks/set-state-in-effect).
  const initialPromptHandledRef = useRef(false);
  useEffect(() => {
    if (initialPromptHandledRef.current) return;
    initialPromptHandledRef.current = true;
    const initialPrompt = consumeParam("prompt");
    if (!initialPrompt) return;
    queueMicrotask(() => submit(initialPrompt));
  }, [submit]);

  // "Open in Playground" on a shared permalink (`?spec=<id>`): show that spec, ready to
  // refine. Nothing is generated.
  const sharedSpecHandledRef = useRef(false);
  useEffect(() => {
    if (sharedSpecHandledRef.current) return;
    sharedSpecHandledRef.current = true;
    const id = consumeParam("spec");
    if (!id) return;
    const failed = () => options?.onNotice?.("That shared spec could not be opened.");
    client
      .get<{ data: StoredSpec }>(specPath(id))
      .then((json) => {
        if (movedOnRef.current) return;
        const shared = decodeSpec(json.data.spec);
        if (!shared) return failed();
        setPinnedSpec(shared);
        // Without this the next prompt would generate a new UI over the shared one.
        enterRefinement();
      })
      .catch((err: unknown) => {
        console.error("[usePlaygroundSession] Failed to load shared spec:", err);
        failed();
      });
  }, [client, options, enterRefinement]);

  const replay = useCallback(
    (id: string) => {
      const entry = specs.find((s) => s.id === id);
      if (!entry || isFailedRefinement(entry)) return;
      const { kind, prompt } = resolveEntry(entry);
      const diff = entry.refinement;
      if (kind === "refine" || diff) {
        // A refinement is replayed by re-applying its stored diff, never by
        // re-sending the bare instruction. Legacy entries carry no diff. A
        // retried node refine is kind "recover", so the diff decides too.
        if (!diff) return;
        const parent = diff.parentId ? specs.find((s) => s.id === diff.parentId) : undefined;
        const parentSpec = parent ? decodeSpec(parent.spec) : null;
        let rebuilt = parentSpec ? applySpecDiff(parentSpec, diff) : null;
        if (!rebuilt?.ok) {
          // Parent evicted or deleted: the diff's `after` onto the entry's own spec.
          const ownSpec = decodeSpec(entry.spec);
          rebuilt = ownSpec ? applySpecDiff(ownSpec, diff) : null;
          if (!rebuilt?.ok) return;
          options?.onNotice?.("The original spec is gone; showing this refinement as saved.");
        }
        if (isStreaming) {
          clearPendingPrompt();
          stop();
        }
        heldIdRef.current = null;
        setHeldId(null);
        // Nothing is sent, so the last run's error and raw lines must be dropped here.
        clear();
        resetTo(null);
        setPinnedSpec(rebuilt.spec);
        return;
      }
      if (isStreaming) stop();
      heldIdRef.current = null;
      setHeldId(null);
      rememberPendingPrompt(prompt);
      promptRef.current = prompt;
      kindRef.current = "generate";
      setRawPrompt(prompt);
      setIsNodeInstruction(false);
      refineSpecRef.current = null;
      resetTo(null);
      void send(prompt);
    },
    [specs, isStreaming, stop, clear, resetTo, send, options]
  );

  // "Retry with error context": when the last attempt failed with a
  // generation/validation error, feed it back to the model instead of a
  // bare resubmit (reuses the same send() call — no new backend endpoint).
  // Always based on the untagged rawPrompt (or a selected entry's prompt),
  // so history labels can never leak into the model prompt. A refine failure's spec context
  // (refineSpecRef, captured at submit-time) is re-embedded so the retry
  // doesn't lose it. A transport failure (auth/network — see
  // isTransportError) isn't recoverable by feeding it back to the model, so
  // that case resubmits without error context, same as having no error at all.
  const retry = useCallback(() => {
    // A failed node refine is retried as a node refine on the same spec; a
    // whole-spec resubmit would replace the user's UI with a subtree.
    const nodeRefine = nodeRefineRef.current;
    if (nodeRefine && !activeEntry) {
      const recoverableError = refineError ?? (error && !isTransportError(error) ? error : null);
      sendNodeRefine(
        nodeRefine.base,
        nodeRefine.key,
        nodeRefine.instruction,
        nodeRefine.parentId,
        recoverableError
      );
      return;
    }
    if (!canRetry) return;
    const retryPrompt = activeEntry ? resolveEntry(activeEntry).prompt : rawPrompt;
    if (!retryPrompt) return;
    if (isStreaming) stop();
    heldIdRef.current = null;
    setHeldId(null);
    rememberPendingPrompt(retryPrompt);
    // A history entry is not the last live run, so that run's error and spec are not its context.
    const recoverableError = activeEntry
      ? null
      : (validationError ?? (error && !isTransportError(error) ? error : null));
    setRawPrompt(retryPrompt);
    setIsNodeInstruction(false);
    promptRef.current = retryPrompt;
    if (activeEntry) refineSpecRef.current = null;
    const refineSpec = refineSpecRef.current;
    const promptWithContext = refineSpec
      ? createRefinementPrompt(refineSpec, retryPrompt)
      : retryPrompt;
    // "refine" wins over "recover": its prompt is only the edit instruction, so
    // History must not offer to replay it as a fresh generation.
    kindRef.current = refineSpec ? "refine" : recoverableError ? "recover" : "generate";
    resetTo(null);
    // Still the same refine, so submitting again after this run fails must refine too.
    if (refineSpec) enterRefinement();
    void send(
      recoverableError
        ? createErrorRecoveryPrompt(promptWithContext, recoverableError.message)
        : promptWithContext
    );
  }, [
    activeEntry,
    canRetry,
    error,
    refineError,
    validationError,
    rawPrompt,
    isStreaming,
    stop,
    resetTo,
    enterRefinement,
    send,
    sendNodeRefine,
  ]);

  const applyDiff = useCallback(
    (diff: SpecDiff | null) => {
      if (!diff || !displaySpec) return;
      const applied = applySpecDiff(displaySpec, diff);
      if (!applied.ok) {
        // The stacks no longer match what is on screen; drop them rather than drift.
        clearDiffs();
        setLastChange(null);
        return;
      }
      setActiveId(null);
      setPinnedSpec(applied.spec);
      setLastChange(diff);
    },
    [displaySpec, clearDiffs]
  );
  const { undo: popUndo, redo: popRedo } = diffHistory;
  const undo = useCallback(() => {
    if (!isStreaming && !savePendingRef.current) applyDiff(popUndo());
  }, [isStreaming, applyDiff, popUndo]);
  const redo = useCallback(() => {
    if (!isStreaming && !savePendingRef.current) applyDiff(popRedo());
  }, [isStreaming, applyDiff, popRedo]);

  const selectHistory = useCallback(
    (id: string) => {
      // Looking at an earlier result while a long generation runs is the
      // useful action. Ignoring the click makes the row look broken, and
      // letting the save steal the row throws away the choice. The run still
      // lands in history either way.
      if (isStreaming) {
        heldIdRef.current = id;
        setHeldId(id);
        if (nodeRefineRef.current) {
          // A node refine in flight must still splice into its base and save
          // its diff, so keep it (resetTo would clear it). Only release the
          // pinned base so the picked row shows.
          setPinnedSpec(null);
          setActiveId(id);
          exitRefinement();
          return;
        }
      } else {
        heldIdRef.current = null;
        setHeldId(null);
      }
      resetTo(id);
    },
    [isStreaming, resetTo, exitRefinement]
  );

  // Clear the underlying error/spec/rawLines too, not just activeId/mode —
  // otherwise displayError stays set (activeId is already null in the
  // common case, so resetTo(null) alone is a no-op for it) and the logo
  // click / sign-out "New Generation" action doesn't show the empty state.
  const reset = useCallback(() => {
    if (isStreaming) stop();
    clearPendingPrompt();
    heldIdRef.current = null;
    setHeldId(null);
    refineSpecRef.current = null;
    clear();
    resetTo(null);
  }, [isStreaming, stop, clear, resetTo]);

  const stopGeneration = useCallback(() => {
    clearPendingPrompt();
    stop();
  }, [stop]);

  const handleDeleteSpec = useCallback(
    (id: string) => {
      void deleteSpec(id);
      if (activeId === id) {
        setActiveId(null);
        // Nothing is running that could still own the preview, so drop what a
        // finished node refine left behind (the streamed subtree, its pin);
        // otherwise the preview falls back to a bare subtree (#14786).
        if (!isStreaming && !nodeRefineRef.current) {
          clear();
          setPinnedSpec(null);
        }
      }
      // A row picked mid-stream is also held; release it, or Share keeps
      // offering a link to the deleted spec.
      if (heldIdRef.current === id) {
        heldIdRef.current = null;
        setHeldId(null);
        // A node refine still in flight streams only a subtree: show its base.
        if (nodeRefineRef.current) setPinnedSpec(nodeRefineRef.current.base);
      }
    },
    [deleteSpec, activeId, isStreaming, clear]
  );

  return {
    mode,
    isFullscreen: playgroundState.isFullscreen,
    galleryOpen: playgroundState.galleryOpen,
    shortcutsOpen: playgroundState.shortcutsOpen,
    toggleFullscreen: playgroundState.toggleFullscreen,
    openGallery: playgroundState.openGallery,
    closeGallery: playgroundState.closeGallery,
    toggleGallery: playgroundState.toggleGallery,
    openShortcuts: playgroundState.openShortcuts,
    closeShortcuts: playgroundState.closeShortcuts,
    toggleShortcuts: playgroundState.toggleShortcuts,
    exitRefinement,

    specs,
    isLoading,
    historyError,
    retryHistory: () => void retryHistory(),
    filter,
    setFilter,

    isStreaming,
    error,
    displaySpec,
    displayRawLines,
    displayError,
    activeSpecId,
    actionableSpecId,
    failedPrompt,
    interruptedPrompt,

    submit,
    refine: enterRefinement,
    refineNode,
    replay,
    retry,
    canRetry,
    selectHistory,
    // Fire-and-forget: toggleFavorite is an optimistic update that already
    // logs its own failure internally (see useSpecsApi), so the caller has
    // nothing further to await.
    toggleFavorite: (id: string) => void toggleFavorite(id),
    deleteSpec: handleDeleteSpec,
    undo,
    redo,
    canUndo: diffHistory.canUndo,
    canRedo: diffHistory.canRedo,
    lastChange,
    reset,
    stop: stopGeneration,
  };
}
