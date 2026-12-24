import { z } from "zod";

/** Widget kinds a chat write tool's input fields can render as. Add a kind only when a write tool needs it. */
export const FIELD_KINDS = [
  "text",
  "longText",
  "number",
  "money",
  "boolean",
  "date",
  "time",
  "partySize",
  "table",
  "days",
  "tags",
  "select",
] as const;

export const FieldKindSchema = z.enum(FIELD_KINDS);

export const FieldOptionSchema = z.object({
  value: z.string(),
  label: z.string(),
});

/** One editable (or, in read mode, displayed) field of a chat proposal or resource card. */
export const FieldDescriptorSchema = z.object({
  field: z.string(),
  kind: FieldKindSchema,
  label: z.string(),
  value: z.unknown(),
  options: z.array(FieldOptionSchema).optional(),
  error: z.string().optional(),
  min: z.number().optional(),
  max: z.number().optional(),
  step: z.number().optional(),
});

/** Stream event asking the user to confirm a write tool call; `fields` drives the editable proposal card. */
export const ActionRequestEventSchema = z.object({
  type: z.literal("action_request"),
  actionId: z.string(),
  toolName: z.string(),
  toolInput: z.unknown(),
  fields: z.array(FieldDescriptorSchema).optional(),
});

/** Stream event carrying a read tool's result as a read-only resource card; the server derives `fields`, the model never picks the widget. */
export const ResourceCardEventSchema = z.object({
  type: z.literal("resource_card"),
  cardId: z.string(),
  toolName: z.string(),
  title: z.string(),
  fields: z.array(FieldDescriptorSchema),
});

export type ResourceCardEvent = z.infer<typeof ResourceCardEventSchema>;
export type FieldKind = z.infer<typeof FieldKindSchema>;
export type FieldOption = z.infer<typeof FieldOptionSchema>;
export type FieldDescriptor = z.infer<typeof FieldDescriptorSchema>;
export type ActionRequestEvent = z.infer<typeof ActionRequestEventSchema>;
