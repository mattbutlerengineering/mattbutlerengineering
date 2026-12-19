import { useCallback, useLayoutEffect, useRef } from "react";

/** A stable getter for the newest `value`, safe to call from callbacks that outlive a render. */
export function useLatest<T>(value: T): () => T {
  const ref = useRef(value);
  useLayoutEffect(() => {
    ref.current = value;
  }, [value]);
  return useCallback(() => ref.current, []);
}
