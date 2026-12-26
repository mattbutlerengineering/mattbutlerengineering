import { parseDesignDoc, type DesignDoc } from "./design-doc.js";

// Adding a file to this folder is the owner's opt-in to publish it (#13964).
const FILES = import.meta.glob<string>(
  ["../content/designs/*.md", "!../content/designs/README.md"],
  { query: "?raw", import: "default", eager: true }
);

export const DESIGNS: readonly DesignDoc[] = Object.entries(FILES)
  .map(([path, raw]) => parseDesignDoc(path.slice(path.lastIndexOf("/") + 1, -".md".length), raw))
  .sort((a, b) => a.title.localeCompare(b.title));
