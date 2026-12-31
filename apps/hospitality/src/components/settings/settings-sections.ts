/** The parts of Settings, in menu order. Each opens from its own address. */
export const SETTINGS_SECTIONS = [
  "you",
  "venue",
  "booking",
  "messages",
  "assistant",
  "team",
] as const;

export type SettingsSection = (typeof SETTINGS_SECTIONS)[number];

export function settingsPath(section: SettingsSection): string {
  return section === "you" ? "/settings" : `/settings?section=${section}`;
}

/** The section an address asks for. Chat links straight to its own cards by hash. */
export function requestedSettingsSection(search: URLSearchParams, hash: string): SettingsSection {
  const asked = SETTINGS_SECTIONS.find((id) => id === search.get("section"));
  return asked ?? (hash.startsWith("#chat-") ? "assistant" : "you");
}
