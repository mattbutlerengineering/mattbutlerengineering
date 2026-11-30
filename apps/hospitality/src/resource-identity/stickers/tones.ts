import styles from "./tones.module.css";

/** Joins tone class names, for example `tone("own", "thin")`. */
export function tone(...names: readonly ToneName[]): string {
  return names.map((name) => styles[name]).join(" ");
}

export type ToneName =
  | "sticker"
  | "own"
  | "deep"
  | "pale"
  | "ink"
  | "orange"
  | "pink"
  | "purple"
  | "blue"
  | "green"
  | "red"
  | "line"
  | "thin"
  | "bare"
  | "shine"
  | "shadow";
