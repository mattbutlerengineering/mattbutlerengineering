import type { Plugin } from "vite";
export function addIntegrity(
  html: string,
  lookup: (name: string) => string | Uint8Array | undefined,
  base?: string
): string;
export function sriPlugin(): Plugin;
