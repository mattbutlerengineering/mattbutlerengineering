import type { FieldDescriptor } from "@mbe/types";
import { TONIGHT_CHANGE_OPTIONS, VENUE_TYPE_OPTIONS } from "./gen-field-descriptors.js";

/** A read tool's result as a read-only resource card: a title and display fields. */
export interface ReadCard {
  readonly title: string;
  readonly fields: FieldDescriptor[];
}

type CardBuilder = (output: Record<string, unknown>) => ReadCard | undefined;

const textField = (field: string, label: string, value: string): FieldDescriptor => ({
  field,
  kind: "text",
  label,
  value,
});

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];

/** One `list_tonight_changes` entry as the words staff would say: its details, comma-separated. */
function tonightChangeDetail(entry: Record<string, unknown>): string {
  const parts = [
    typeof entry.closeAt === "string" ? entry.closeAt : undefined,
    typeof entry.covers === "number" ? String(entry.covers) : undefined,
    ...strings(entry.tables),
    typeof entry.from === "string" && typeof entry.to === "string"
      ? `${entry.from} to ${entry.to}`
      : undefined,
    typeof entry.service === "string" ? entry.service : undefined,
  ];
  const detail = parts.filter((p): p is string => p !== undefined).join(", ");
  return detail === "" ? "In force" : detail;
}

function tonightChangesCard(output: Record<string, unknown>): ReadCard | undefined {
  if (!Array.isArray(output.changes)) return undefined;
  const entries = output.changes.filter(
    (c): c is Record<string, unknown> => typeof c === "object" && c !== null
  );
  const fields = entries.map((entry, i) => {
    const change = typeof entry.change === "string" ? entry.change : "";
    const label = Object.hasOwn(TONIGHT_CHANGE_OPTIONS, change)
      ? TONIGHT_CHANGE_OPTIONS[change as keyof typeof TONIGHT_CHANGE_OPTIONS]
      : "Change";
    return textField(`change-${i}`, label, tonightChangeDetail(entry));
  });
  const undoable = output.undoable as { summary?: unknown } | null | undefined;
  if (typeof undoable?.summary === "string") {
    fields.push(textField("undoable", "Can undo", undoable.summary));
  }
  return {
    title: "Tonight's changes",
    fields:
      entries.length === 0 && fields.length === 0
        ? [textField("changes", "Tonight", "No changes in force")]
        : fields,
  };
}

const NOT_SET = "Not set";

/** A venue setting or profile value in staff words; an unset value reads "Not set". */
function settingValue(value: unknown): string {
  if (value === true) return "Yes";
  if (value === false) return "No";
  if (typeof value === "number") return String(value);
  if (typeof value === "string" && value !== "") {
    return Object.hasOwn(VENUE_TYPE_OPTIONS, value)
      ? VENUE_TYPE_OPTIONS[value as keyof typeof VENUE_TYPE_OPTIONS]
      : value;
  }
  if (Array.isArray(value) && strings(value).length > 0) return strings(value).join(", ");
  return NOT_SET;
}

/** The get_venue_settings keys in display order, with the staff label the write cards use. */
const VENUE_SETTING_LABELS: readonly (readonly [string, string])[] = [
  ["maxPartySize", "Largest party"],
  ["phone", "Phone for larger parties"],
  ["defaultReservationDuration", "Booking length (minutes)"],
  ["requirePhone", "Require a phone number"],
  ["requireEmail", "Require an email"],
  ["confirmationEmailEnabled", "Send confirmation emails"],
  ["reminderEmailEnabled", "Send reminder emails"],
];
const VENUE_PROFILE_LABELS: readonly (readonly [string, string])[] = [
  ["type", "Type"],
  ["cuisines", "Cuisines"],
  ["website", "Website"],
  ["description", "Description"],
];

const bag = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

function venueSettingsCard(output: Record<string, unknown>): ReadCard | undefined {
  if (typeof output.name !== "string" || typeof output.settings !== "object") return undefined;
  const settings = bag(output.settings);
  const profile = bag(output.profile);
  return {
    title: "Venue settings",
    fields: [
      textField("name", "Name", output.name),
      ...VENUE_SETTING_LABELS.map(([key, label]) =>
        textField(key, label, settingValue(settings[key]))
      ),
      ...VENUE_PROFILE_LABELS.map(([key, label]) =>
        textField(key, label, settingValue(profile[key]))
      ),
    ],
  };
}

const countOf = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function floorPlansCard(output: Record<string, unknown>): ReadCard | undefined {
  if (!Array.isArray(output.floorPlans)) return undefined;
  const plans = output.floorPlans.filter(
    (p): p is Record<string, unknown> => typeof p === "object" && p !== null
  );
  const fields =
    plans.length === 0
      ? [textField("floorPlans", "Floor plans", "No floor plans")]
      : plans.map((p, i) => {
          const tables = typeof p.tables === "number" ? p.tables : 0;
          const seats = typeof p.capacity === "number" ? p.capacity : 0;
          const detail = [
            p.active === true ? "Active" : "",
            countOf(tables, "table", "tables"),
            countOf(seats, "seat", "seats"),
          ].filter((part) => part !== "");
          return textField(`plan-${i}`, String(p.name ?? "Floor plan"), detail.join(", "));
        });
  return { title: "Floor plans", fields };
}

/** Read tools whose result renders as a resource card. A tool absent here keeps its model-composed view. */
const READ_TOOL_CARDS: Readonly<Record<string, CardBuilder>> = {
  list_tonight_changes: tonightChangesCard,
  get_venue_settings: venueSettingsCard,
  list_floor_plans: floorPlansCard,
};

/** The read-only card for a read tool's result; undefined for an unmapped tool or a failed or malformed result. */
export function describeReadResult(toolName: string, output: unknown): ReadCard | undefined {
  if (!Object.hasOwn(READ_TOOL_CARDS, toolName)) return undefined;
  if (typeof output !== "object" || output === null) return undefined;
  if (typeof (output as { error?: unknown }).error === "string") return undefined;
  return READ_TOOL_CARDS[toolName]!(output as Record<string, unknown>);
}
