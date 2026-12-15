import { load } from "js-yaml";

/** Count `paths.<glob>.ignore` items in an actionlint config by parsing the YAML. */
export function countIgnoreEntries(configText) {
  const paths = load(configText)?.paths ?? {};
  return Object.values(paths).reduce(
    (n, rule) => n + (Array.isArray(rule?.ignore) ? rule.ignore.length : 0),
    0
  );
}
