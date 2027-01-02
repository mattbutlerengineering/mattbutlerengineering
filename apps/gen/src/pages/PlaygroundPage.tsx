import { useState } from "react";
import { ErrorBoundary, useToast } from "@mattbutlerengineering/rialto";
import { AppShell, useAppShellPanels } from "../components/AppShell.js";
import { HistoryPanel } from "../components/HistoryPanel.js";
import { PreviewPane } from "../components/PreviewPane.js";
import { NodeInspector } from "../components/NodeInspector.js";
import { JsonInspector } from "../components/JsonInspector.js";
import { PromptBar } from "../components/PromptBar.js";
import { TemplateGallery } from "../components/TemplateGallery.js";
import { KeyboardShortcuts } from "../components/KeyboardShortcuts.js";
import { useCopyToClipboard } from "../hooks/useCopyToClipboard.js";
import { useShortcuts } from "../hooks/useShortcuts.js";
import { usePlayground, buildPlaygroundCommandItems } from "../hooks/usePlayground.js";
import type { PlaygroundSession } from "./usePlaygroundSession.js";
import styles from "./PlaygroundPage.module.css";

/**
 * Workbench behaviour (the generation session, completion/error toasts, global
 * keyboard shortcuts, and shell-level callbacks) is owned by usePlayground, so
 * this component stays a thin view. Session state itself (streaming, active
 * entry, refinement mode, history) lives in usePlaygroundSession underneath it;
 * history is database-backed via useSpecsApi and survives page refresh.
 * Three-column layout: HistoryPanel | PreviewPane | JsonInspector
 * with AppShell wrapping the top bar and PromptBar at the bottom.
 *
 * Panel open/close state (history / inspector / command palette) is owned by
 * AppShell; this page reads it through useAppShellPanels and composes the
 * AppShell.HistoryRegion / AppShell.InspectorRegion / AppShell.CommandPalette
 * compound children instead of threading toggle callbacks and paired flags.
 *
 * Responsive behavior:
 * - Desktop (>1024px): 3-column grid
 * - Tablet (768-1024px): 2-column (history hidden by default)
 * - Mobile (<768px): single column (panels shown as overlays)
 *
 * Refinement mode: embeds the current spec as context in the /api/gen/ui
 * prompt so the model applies modifications without starting over.
 * Each refinement saves as a new entry in the database.
 */
export function PlaygroundPage() {
  const { session, toggleTheme, onSignOut, onLogoClick, onTemplatesOpen } = usePlayground();

  return (
    <AppShell
      isFullscreen={session.isFullscreen}
      onSignOut={onSignOut}
      onLogoClick={onLogoClick}
      onTemplatesOpen={onTemplatesOpen}
      onShortcutsOpen={session.openShortcuts}
    >
      <PlaygroundBody session={session} onSignOut={onSignOut} toggleTheme={toggleTheme} />
    </AppShell>
  );
}

interface PlaygroundBodyProps {
  session: PlaygroundSession;
  onSignOut: () => void;
  toggleTheme: () => void;
}

/**
 * The playground content rendered inside AppShell. Reads shell-owned panel
 * state (history / inspector visibility, breakpoint, palette controls) via
 * useAppShellPanels and composes the AppShell panel regions + command
 * palette. Session transitions (submit/refine/replay/retry/selectHistory)
 * are delegated to the session object — this component owns no choreography.
 */
export function PlaygroundBody({ session, onSignOut, toggleTheme }: PlaygroundBodyProps) {
  const {
    historyVisible,
    inspectorVisible,
    breakpoint,
    toggleHistory,
    toggleInspector,
    closeOverlays,
    closePalette,
  } = useAppShellPanels();
  const { toast } = useToast();
  const { copy } = useCopyToClipboard();
  const isMobileOrTablet = breakpoint !== "desktop";

  const {
    mode,
    isFullscreen,
    galleryOpen,
    shortcutsOpen,
    specs,
    isLoading,
    historyError,
    retryHistory,
    filter,
    setFilter,
    isStreaming,
    displaySpec,
    displayRawLines,
    displayError,
    activeSpecId,
    actionableSpecId,
    failedPrompt,
    interruptedPrompt,
    submit,
    refine,
    refineNode,
    exitRefinement,
    replay,
    retry,
    canRetry,
    selectHistory,
    toggleFavorite,
    deleteSpec,
    undo,
    redo,
    canUndo,
    canRedo,
    lastChange,
    reset,
    stop,
    toggleFullscreen,
    closeGallery,
    toggleGallery,
    toggleShortcuts,
    openGallery,
    openShortcuts,
    closeShortcuts,
  } = session;

  // Selection belongs to the spec it was made on; derive it away when the displayed spec changes.
  const [selection, setSelection] = useState<{ spec: typeof displaySpec; key: string | null }>({
    spec: displaySpec,
    key: null,
  });
  const selectedKey = selection.spec === displaySpec ? selection.key : null;
  const setSelectedKey = (key: string | null) => setSelection({ spec: displaySpec, key });
  // A refinement replaces the displayed spec, which drops the selection; keep the
  // changed component in the inspector so its added/removed types stay visible.
  const inspectedKey =
    selectedKey ?? (lastChange && displaySpec?.elements[lastChange.path] ? lastChange.path : null);

  // ---------------------------------------------------------------------------
  // Handlers — breakpoint-driven overlay closing is a shell concern, kept here.
  // ---------------------------------------------------------------------------

  function handleSelectHistory(id: string) {
    selectHistory(id);
    if (isMobileOrTablet) closeOverlays();
  }

  function handleReplay(id: string) {
    replay(id);
    if (isMobileOrTablet) closeOverlays();
  }

  function handleToggleFavorite(id: string) {
    toggleFavorite(id);
  }

  function handleShare(_id: string) {
    // onShare is called after clipboard write in PreviewPane; no additional action needed here
  }

  function handleTemplateSelect(prompt: string) {
    toast({ title: "Generating from template...", variant: "accent", duration: 2000 });
    submit(prompt, { fresh: true });
  }

  // One global keydown listener, driven by the shared shortcut table. Stop is
  // only wired while streaming and no dialog owns Escape.
  useShortcuts({
    newGeneration: reset,
    templates: toggleGallery,
    history: toggleHistory,
    inspector: toggleInspector,
    fullscreen: toggleFullscreen,
    help: toggleShortcuts,
    undo: canUndo && !isStreaming ? undo : undefined,
    redo: canRedo && !isStreaming ? redo : undefined,
    stop: isStreaming && !galleryOpen && !shortcutsOpen ? stop : undefined,
  });

  // Command palette items are built by the pure buildPlaygroundCommandItems
  // helper (in usePlayground): it takes this body's session-derived state and
  // shell panel controls and returns the item array.
  const commandItems = buildPlaygroundCommandItems({
    isStreaming,
    displaySpec,
    reset,
    toggleFullscreen,
    stop,
    openGallery,
    openShortcuts,
    copy,
    toggleTheme,
    onSignOut,
    closePalette,
    toggleHistory,
    toggleInspector,
  });

  // Build layout data attributes for CSS-driven responsive grid
  const layoutClassName = isFullscreen ? styles.layoutFullscreen : styles.layout;

  return (
    <>
      <div
        className={layoutClassName}
        data-history={historyVisible}
        data-inspector={inspectorVisible}
      >
        <AppShell.HistoryRegion>
          <HistoryPanel
            entries={specs}
            activeId={activeSpecId}
            filter={filter}
            isLoading={isLoading}
            error={historyError}
            onRetry={retryHistory}
            onSelect={handleSelectHistory}
            onReplay={handleReplay}
            onToggleFavorite={handleToggleFavorite}
            onDelete={deleteSpec}
            onFilterChange={setFilter}
          />
        </AppShell.HistoryRegion>

        {/* One grid cell: the node panel sits beside the preview, not in its own column */}
        <div className={styles.previewColumn}>
          <ErrorBoundary
            fallback={
              <div style={{ padding: "var(--rialto-space-lg)", textAlign: "center" }}>
                {/* eslint-disable mbe-local/prefer-rialto-components -- rialto unavailable inside an ErrorBoundary fallback */}
                <p>Preview failed to render.</p>
                <button
                  type="button"
                  onClick={() => window.location.reload()}
                  style={{
                    marginBlockStart: "var(--rialto-space-sm)",
                    padding: "var(--rialto-space-xs) var(--rialto-space-sm)",
                    borderRadius: "var(--rialto-radius-default)",
                    border: "1px solid var(--rialto-border)",
                    background: "var(--rialto-surface-elevated)",
                    color: "var(--rialto-text-primary)",
                    cursor: "pointer",
                  }}
                >
                  Retry
                </button>
                {/* eslint-enable mbe-local/prefer-rialto-components */}
              </div>
            }
          >
            <PreviewPane
              spec={displaySpec}
              isStreaming={isStreaming}
              error={displayError}
              onRetry={canRetry ? retry : undefined}
              activeSpecId={actionableSpecId}
              onShare={handleShare}
              onRefine={refine}
              isRefinementMode={mode === "refine"}
              onSuggestionClick={submit}
              isFullscreen={isFullscreen}
              onToggleFullscreen={toggleFullscreen}
              selectedKey={selectedKey}
              changedKey={lastChange?.path ?? null}
              onSelectNode={setSelectedKey}
            />
          </ErrorBoundary>

          {inspectedKey && displaySpec && (
            <NodeInspector
              spec={displaySpec}
              selectedKey={inspectedKey}
              change={lastChange}
              onSelectNode={setSelectedKey}
              onRefineNode={refineNode}
              isBusy={isStreaming}
            />
          )}
        </div>

        <AppShell.InspectorRegion>
          <ErrorBoundary
            fallback={
              <div style={{ padding: "var(--rialto-space-lg)", textAlign: "center" }}>
                {/* eslint-disable mbe-local/prefer-rialto-components -- rialto unavailable inside an ErrorBoundary fallback */}
                <p>Inspector failed to render.</p>
                <button
                  type="button"
                  onClick={() => window.location.reload()}
                  style={{
                    marginBlockStart: "var(--rialto-space-sm)",
                    padding: "var(--rialto-space-xs) var(--rialto-space-sm)",
                    borderRadius: "var(--rialto-radius-default)",
                    border: "1px solid var(--rialto-border)",
                    background: "var(--rialto-surface-elevated)",
                    color: "var(--rialto-text-primary)",
                    cursor: "pointer",
                  }}
                >
                  Retry
                </button>
                {/* eslint-enable mbe-local/prefer-rialto-components */}
              </div>
            }
          >
            <JsonInspector
              rawLines={displayRawLines}
              isStreaming={isStreaming}
              error={displayError}
            />
          </ErrorBoundary>
        </AppShell.InspectorRegion>
      </div>
      <PromptBar
        onSubmit={submit}
        onStop={stop}
        isStreaming={isStreaming}
        disabled={false}
        mode={mode}
        onExitRefinement={exitRefinement}
        failedPrompt={failedPrompt}
        failedError={displayError}
        initialPrompt={interruptedPrompt}
      />
      <TemplateGallery open={galleryOpen} onClose={closeGallery} onSelect={handleTemplateSelect} />
      <KeyboardShortcuts open={shortcutsOpen} onClose={closeShortcuts} />
      <AppShell.CommandPalette items={commandItems} />
    </>
  );
}
