import { useRef, type KeyboardEvent, type PointerEvent } from "react";
import { MIN_DRAWER_WIDTH } from "./drawer-width.js";
import styles from "./Drawer.module.css";

interface DrawerResizeHandleProps {
  label: string;
  panelId: string;
  width: number;
  maxWidth: number;
  direction: 1 | -1;
  onPreview: (width: number | null) => void;
  onCommit: (width: number | null) => void;
}

export function DrawerResizeHandle({
  label,
  panelId,
  width,
  maxWidth,
  direction,
  onPreview,
  onCommit,
}: DrawerResizeHandleProps) {
  const dragRef = useRef<{ pointerId: number; x: number; width: number } | null>(null);

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || dragRef.current) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = { pointerId: event.pointerId, x: event.clientX, width };
  }

  function dragWidth(event: PointerEvent<HTMLDivElement>) {
    const start = dragRef.current;
    if (start?.pointerId !== event.pointerId) return null;
    return start.width + (event.clientX - start.x) * direction;
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const steps: Record<string, number> = {
      ArrowLeft: width - 16 * direction,
      ArrowRight: width + 16 * direction,
      Home: MIN_DRAWER_WIDTH,
      End: maxWidth,
    };
    const target = steps[event.key];
    if (typeof target !== "number") return;
    event.preventDefault();
    onCommit(target);
  }

  return (
    <div
      className={styles.resizeHandle}
      role="separator"
      tabIndex={0}
      aria-label={label}
      aria-controls={panelId}
      aria-orientation="vertical"
      aria-valuemin={MIN_DRAWER_WIDTH}
      aria-valuemax={Math.max(width, maxWidth)}
      aria-valuenow={width}
      data-focus-trap-skip-initial="true"
      onKeyDown={onKeyDown}
      onDoubleClick={() => onCommit(null)}
      onPointerDown={onPointerDown}
      onPointerMove={(event) => {
        const next = dragWidth(event);
        if (next !== null) onPreview(next);
      }}
      onPointerUp={(event) => {
        const next = dragWidth(event);
        if (next === null) return;
        const moved = event.clientX !== dragRef.current?.x;
        dragRef.current = null;
        if (moved) onCommit(next);
        else onPreview(null);
      }}
      onLostPointerCapture={(event) => {
        if (dragRef.current?.pointerId !== event.pointerId) return;
        dragRef.current = null;
        onPreview(null);
      }}
    />
  );
}
