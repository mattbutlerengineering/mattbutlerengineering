import { load } from "js-yaml";

/** Count `rules.<rule>.ignore` items in a zizmor config by parsing the YAML. */
export function countZizmorIgnoreEntries(configText) {
  const rules = load(configText)?.rules ?? {};
  return Object.values(rules).reduce(
    (n, rule) => n + (Array.isArray(rule?.ignore) ? rule.ignore.length : 0),
    0
  );
}
