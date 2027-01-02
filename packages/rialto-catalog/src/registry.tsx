/**
 * Rialto Catalog Registry
 *
 * Client-side registry mapping component type names to Rialto React components.
 * This is the bridge between AI-generated JSON specs and rendered Rialto components.
 *
 * IMPORTANT: This file must remain client-safe.
 * - Only imports from @json-render/react (NOT @json-render/core)
 * - Does NOT import Zod
 * - Ships to the browser alongside React
 *
 * Prop validation runs at the registry seam: `withSchemaValidation` (below)
 * runs each element's alias-normalized props through the matching generated Zod
 * schema (`generatedSchemas`) via `safeParse` before the adapter is invoked. On
 * failure it renders a subtle, accessible inline fallback instead of calling the
 * adapter, so one malformed or incomplete element degrades on its own rather
 * than dereferencing a missing prop and throwing (which would blank the whole
 * preview). Adapters therefore accept `any`/narrowly-cast props and can trust
 * the shape once they run — the runtime guarantee comes from the seam, not from
 * TypeScript.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */

import { defineRegistry } from "@json-render/react";
import {
  Accordion,
  Autocomplete,
  Collapsible,
  DateRangePicker,
  InputGroup,
  TextArea,
  Alert,
  AppBar,
  AspectRatio,
  Avatar,
  Badge,
  Banner,
  BarChart,
  Breadcrumb,
  Button,
  Card,
  Checkbox,
  Combobox,
  CommandPalette,
  ConfirmDialog,
  ContextMenu,
  DataList,
  DataTable,
  DepartureBoard,
  Dialog,
  DisabledTooltip,
  Divider,
  Drawer,
  DropdownMenu,
  EmptyState,
  ErrorBoundary,
  Footer,
  GlobalNav,
  GuestCards,
  Handshake,
  Heading,
  Hero,
  FileUpload,
  HoverCard,
  IconButton,
  ImageUpload,
  Listbox,
  Input,
  Kbd,
  LoyaltyCard,
  Meter,
  Navbar,
  NavigationMenu,
  NumberInput,
  PageHeader,
  PaymentCard,
  PinInput,
  Pagination,
  Popover,
  Progress,
  ReservationList,
  ScrollArea,
  SegmentedControl,
  Select,
  Sidebar,
  Skeleton,
  SkeletonGroup,
  SourceChip,
  Slider,
  SplitScreenExit,
  Stack,
  Stat,
  StatusLED,
  Steps,
  Table,
  Tabs,
  Tag,
  TagsInput,
  Text,
  ThemeToggle,
  Timeline,
  TimeSlots,
  Toggle,
  Tree,
  Tooltip,
} from "@mattbutlerengineering/rialto";
import type {
  DateRangeValue,
  DepartureBoardProps,
  GuestCard,
  ReservationListRow,
  StatProps,
  StatusLEDProps,
  TagProps,
  TimelineProps,
} from "@mattbutlerengineering/rialto";
import { catalog } from "./catalog.js";
import { catalogMeta } from "./generated-catalog.js";
import { generatedSchemas } from "./generated-schemas.js";
import {
  Children,
  useEffect,
  useState,
  type ComponentProps,
  type CSSProperties,
  type ReactNode,
} from "react";

const TIMELINE_STATUSES: ReadonlySet<string> = new Set([
  "completed",
  "active",
  "upcoming",
  "error",
]);

function isTimelineStatus(
  status: string
): status is NonNullable<TimelineProps["events"][number]["status"]> {
  return TIMELINE_STATUSES.has(status);
}

/** A party size as a number, from a number or a numeric string; undefined otherwise. */
function toPartySize(value: unknown): number | undefined {
  if (typeof value === "number") return Number.isFinite(value) ? value : undefined;
  if (typeof value !== "string" || value.trim() === "") return undefined;
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined;
}

/** A string with something other than whitespace in it — a blank word reads as missing. */
function isFilled(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== "";
}

/** Rows a reservation list can show: time, party size and status present (gen-ui-elements-2). */
function usableReservations(rows: readonly Record<string, unknown>[]): ReservationListRow[] {
  const usable = rows.flatMap(({ time, guest, partySize, status }) => {
    const size = toPartySize(partySize);
    return isFilled(time) && isFilled(status) && size !== undefined
      ? [{ time, guest: typeof guest === "string" ? guest : undefined, partySize: size, status }]
      : [];
  });
  return sortByDateWhenDated(usable);
}

const DATED_TIME = /^\d{4}-\d{2}-\d{2} \d{1,2}:\d{2}/;

/** Multi-date rows carry "YYYY-MM-DD HH:mm"; order them by date then time (#9472). Undated lists keep their order. */
function sortByDateWhenDated(rows: ReservationListRow[]): ReservationListRow[] {
  if (rows.length < 2 || !rows.every((r) => DATED_TIME.test(r.time))) return rows;
  const key = (t: string) => t.replace(/ (\d):/, " 0$1:");
  return [...rows].sort((a, b) => key(a.time).localeCompare(key(b.time)));
}

/** Cards a guest list can show: name, visits and risk present; blank tags dropped (gen-ui-elements-2). */
function usableGuests(cards: readonly Record<string, unknown>[]): GuestCard[] {
  return cards.flatMap(({ name, visits, risk, tags }) => {
    const count = toPartySize(visits);
    return isFilled(name) && isFilled(risk) && count !== undefined
      ? [{ name, visits: count, risk, tags: Array.isArray(tags) ? tags.filter(isFilled) : [] }]
      : [];
  });
}

/** A slot's child elements when there are some, else the element's own words (F24). */
function slotOr(children: ReactNode, words: unknown): ReactNode {
  return Children.count(children) > 0 ? children : (words as ReactNode);
}

type MenuEntries = ComponentProps<typeof DropdownMenu>["items"] &
  ComponentProps<typeof ContextMenu>["items"];

/** Spec entries as menu entries; an item with a blank label reads as missing and is dropped. */
function toMenuEntries(entries: readonly MenuEntrySpec[], onSelect: () => void): MenuEntries {
  return entries.flatMap((entry, index): MenuEntries => {
    if (entry.type === "divider") return [{ type: "divider" }];
    if (!isFilled(entry.label)) return [];
    if (entry.type === "label") return [{ type: "label", label: entry.label }];
    return [
      {
        id: entry.id ?? `${entry.label}-${index}`,
        label: entry.label,
        shortcut: entry.shortcut,
        disabled: entry.disabled,
        destructive: entry.destructive,
        onSelect,
      },
    ];
  });
}

/** What a json-render adapter receives; `P` is the element's validated props. */
interface AdapterArgs<P> {
  props: P;
  children?: ReactNode;
  emit: (event: string) => void;
}

/** Narrow an adapter to its element's validated props (the seam has already checked them). */
function typed<P>(render: (args: AdapterArgs<P>) => ReactNode): AdapterFn {
  return (context) => render({ ...context, props: context.props as P });
}

interface PinInputSpecProps {
  length?: number;
  mask?: boolean;
  type?: "numeric" | "alphanumeric";
  size?: "sm" | "md" | "lg";
  label?: string;
  hint?: string;
  error?: boolean;
  required?: boolean;
  showOptional?: boolean;
  disabled?: boolean;
  disabledReason?: string;
  value?: string;
}

/**
 * PinInput is fully controlled (`value` defaults to ""), so a JSON spec — which
 * carries no state store — needs the typed digits held here or the cells never fill.
 */
function PinInputAdapter({ props, emit }: AdapterArgs<PinInputSpecProps>) {
  const [value, setValue] = useHeldPreset<string>(props.value, "");
  return (
    <PinInput
      {...props}
      value={value}
      onChange={(next) => {
        setValue(next);
        emit("change");
      }}
      onComplete={() => emit("complete")}
    />
  );
}

interface NumberInputSpecProps {
  value?: number;
  min?: number;
  max?: number;
  step?: number;
  label?: string;
  hint?: string;
  error?: boolean;
  required?: boolean;
  disabled?: boolean;
  disabledReason?: string;
  showOptional?: boolean;
  size?: "small" | "default" | "large";
}

/** NumberInput is fully controlled, so the spec's value is held here as it steps. */
function NumberInputAdapter({ props, emit }: AdapterArgs<NumberInputSpecProps>) {
  const [value, setValue] = useHeldPreset<number>(props.value, props.min ?? 0);
  return (
    <NumberInput
      {...props}
      value={value}
      onChange={(next) => {
        setValue(next);
        emit("change");
      }}
    />
  );
}

interface DateRangePickerSpecProps {
  min?: string;
  max?: string;
  locale?: string;
  label?: string;
  placeholder?: string;
  placement?: "top" | "bottom" | "left" | "right";
}

/** DateRangePicker is fully controlled, so the picked range is held here. */
function DateRangePickerAdapter({ props, emit }: AdapterArgs<DateRangePickerSpecProps>) {
  const [value, setValue] = useState<DateRangeValue>({ start: null, end: null });
  return (
    <DateRangePicker
      {...props}
      value={value}
      onChange={(next) => {
        setValue(next);
        emit("change");
      }}
    />
  );
}

interface TextAreaSpecProps {
  label?: string;
  hint?: string;
  error?: boolean;
  autoResize?: boolean;
  maxLength?: number;
  disabledReason?: string;
  showOptional?: boolean;
}

interface AutocompleteSpecProps {
  label?: string;
  hint?: string;
  options: { value: string; label: string }[];
  emptyText?: string;
  disabled?: boolean;
  disabledReason?: string;
  showOptional?: boolean;
}

interface CollapsibleSpecProps {
  trigger: string;
  open?: boolean;
  defaultOpen?: boolean;
  disabled?: boolean;
  headingTag?: "h2" | "h3" | "h4" | "h5" | "h6";
}

interface SegmentedControlSpecProps {
  segments: { id: string; label: string; disabled?: boolean }[];
  value?: string;
  size?: "sm" | "md";
}

type ImageUploadSpecProps = Omit<
  ComponentProps<typeof ImageUpload>,
  "onChange" | "onValidationError"
>;

/** ImageUpload previews only from `value`; hold a local preview URL and validation error here. */
function ImageUploadAdapter({ props, emit }: AdapterArgs<ImageUploadSpecProps>) {
  const [preview, setPreview] = useHeldPreset<string | undefined>(props.value, undefined);
  const [error, setError] = useHeldPreset<string | undefined>(props.error, undefined);
  useEffect(
    () => () => {
      if (preview?.startsWith("blob:")) URL.revokeObjectURL(preview);
    },
    [preview]
  );
  return (
    <ImageUpload
      {...props}
      value={preview}
      error={error}
      onChange={(file) => {
        setError(undefined);
        setPreview(file ? URL.createObjectURL(file) : undefined);
        emit("change");
      }}
      onValidationError={setError}
    />
  );
}

/** SegmentedControl is fully controlled, so the selected id is held here. */
function SegmentedControlAdapter({ props, emit }: AdapterArgs<SegmentedControlSpecProps>) {
  const [value, setValue] = useHeldPreset<string>(props.value, props.segments[0]?.id ?? "");
  return (
    <SegmentedControl
      segments={props.segments}
      size={props.size}
      value={value}
      onChange={(next) => {
        setValue(next);
        emit("change");
      }}
    />
  );
}

interface PaginationSpecProps {
  page: number;
  totalPages: number;
  siblingCount?: number;
  ariaLabel?: string;
}

/** Pagination is fully controlled, so the current page is held here. */
function PaginationAdapter({ props, emit }: AdapterArgs<PaginationSpecProps>) {
  const [page, setPage] = useHeldPreset<number>(props.page, props.page);
  return (
    <Pagination
      {...props}
      page={page}
      onChange={(next) => {
        setPage(next);
        emit("change");
      }}
    />
  );
}

/**
 * A spec's preset is where a control starts, not where it stays: hold the user's
 * change here, and start over when the spec sends a new preset. A spec that never
 * had a preset leaves the control uncontrolled; one that drops it keeps the value.
 */
function usePreset<T>(preset: T | undefined): [T | undefined, (next: T) => void] {
  const [held, setHeld] = useState({ preset, value: preset });
  if (preset !== undefined && !Object.is(held.preset, preset)) setHeld({ preset, value: preset });
  return [
    held.value,
    (next) => {
      if (held.value !== undefined) setHeld({ preset: held.preset, value: next });
    },
  ];
}

/**
 * `usePreset` for a component that is always controlled: it shows `fallback` until
 * the spec or the user gives it a value.
 */
function useHeldPreset<T>(preset: T | undefined, fallback: T): [T, (next: T) => void] {
  const [held, setHeld] = useState({ preset, value: preset ?? fallback });
  if (preset !== undefined && !Object.is(held.preset, preset)) setHeld({ preset, value: preset });
  return [held.value, (next) => setHeld({ preset: held.preset, value: next })];
}

function SelectAdapter({ props, emit }: AdapterArgs<ComponentProps<typeof Select>>) {
  const [value, setValue] = usePreset(props.value);
  return (
    <Select
      label={props.label}
      options={props.options}
      placeholder={props.placeholder}
      hint={props.hint}
      error={props.error}
      value={value}
      defaultValue={props.defaultValue}
      disabled={props.disabled}
      disabledReason={props.disabledReason}
      onChange={(next) => {
        setValue(next);
        emit("change");
      }}
    />
  );
}

interface ComboboxSpecProps {
  label?: string;
  options: { value: string; label: string; disabled?: boolean }[];
  placeholder?: string;
  value?: string;
  multiple?: boolean;
  disabled?: boolean;
  disabledReason?: string;
  "aria-label"?: string;
}

function ComboboxAdapter({ props, emit }: AdapterArgs<ComboboxSpecProps>) {
  const [value, setValue] = usePreset(props.value);
  return (
    <Combobox
      label={props.label}
      options={props.options}
      placeholder={props.placeholder}
      value={value}
      multiple={props.multiple}
      disabled={props.disabled}
      disabledReason={props.disabledReason}
      aria-label={props["aria-label"]}
      onChange={(next) => {
        setValue(next);
        emit("change");
      }}
      onValuesChange={() => emit("change")}
    />
  );
}

function ToggleAdapter({ props, emit }: AdapterArgs<ComponentProps<typeof Toggle>>) {
  const [checked, setChecked] = usePreset(props.checked);
  return (
    <Toggle
      label={props.label}
      hint={props.hint}
      error={props.error}
      checked={checked}
      disabled={props.disabled}
      disabledReason={props.disabledReason}
      onCheckedChange={(next) => {
        setChecked(next);
        emit("change");
      }}
    />
  );
}

function CheckboxAdapter({ props, emit }: AdapterArgs<ComponentProps<typeof Checkbox>>) {
  const [checked, setChecked] = usePreset(props.checked);
  // A state the spec shows, not an answer to keep: dropping it clears it.
  const [indeterminate, setIndeterminate] = usePreset(props.indeterminate ?? false);
  return (
    <Checkbox
      label={props.label}
      description={props.description}
      checked={checked}
      indeterminate={indeterminate}
      disabled={props.disabled}
      onCheckedChange={(next) => {
        setChecked(next);
        setIndeterminate(false);
        emit("change");
      }}
    />
  );
}

interface SliderSpecProps {
  min?: number;
  max?: number;
  step?: number;
  value?: number;
  defaultValue?: number;
  label?: string;
  hint?: string;
  error?: boolean;
  required?: boolean;
  showOptional?: boolean;
  showValue?: boolean;
  disabled?: boolean;
  disabledReason?: string;
}

function SliderAdapter({ props, emit }: AdapterArgs<SliderSpecProps>) {
  const [value, setValue] = usePreset(props.value);
  return (
    <Slider
      {...props}
      value={value}
      onChange={(next) => {
        setValue(next);
        emit("change");
      }}
    />
  );
}

function CollapsibleAdapter({
  props,
  children,
}: {
  props: CollapsibleSpecProps;
  children?: ReactNode;
}) {
  const [open, setOpen] = usePreset(props.open);
  return (
    <Collapsible {...props} open={open} onOpenChange={setOpen}>
      {children}
    </Collapsible>
  );
}

function TabsAdapter({ props }: Pick<AdapterArgs<ComponentProps<typeof Tabs>>, "props">) {
  const [value, setValue] = usePreset(props.value);
  return (
    <Tabs tabs={props.tabs} value={value} defaultTab={props.defaultTab} onTabChange={setValue} />
  );
}

interface MenuEntrySpec {
  type?: "item" | "divider" | "label";
  id?: string;
  label?: string;
  shortcut?: string;
  disabled?: boolean;
  destructive?: boolean;
}

// Toast is intentionally omitted from this registry.
// Toast uses the useToast() hook pattern (a provider, not a rendered element)
// and cannot be instantiated as a declarative component from a JSON spec.
// AI-generated specs should use the navigate/validateForm actions instead
// of trying to render Toast directly.

/**
 * Row identity for Table/DataTable. A JSON spec cannot carry a `rowKey`
 * function, so the adapters derive it: `row.id ?? index`. The component calls
 * rowKey(row) with only the row, so the index is resolved by row reference.
 */
function rowIdentity(data: readonly Record<string, unknown>[]) {
  const indexes = new Map(data.map((row, index) => [row, index]));
  return (row: Record<string, unknown>): string | number => {
    const id = row.id;
    return typeof id === "string" || typeof id === "number" ? id : `row-${indexes.get(row) ?? 0}`;
  };
}

/* ── Alias seam ──────────────────────────────────────────────────
 * ADR-013 moves prop aliases out of the adapters and into declarative
 * `aliases` maps on each `*.catalog.ts`, which flow into `catalogMeta`. The
 * helpers below are the single runtime that consumes them, so the declarative
 * maps stay load-bearing instead of drifting into dead data. */

/** Registry adapter shape: json-render invokes it with the resolved context. */
type AdapterFn = (context: AdapterContext) => ReactNode;

interface AdapterContext {
  readonly props: unknown;
  readonly children?: ReactNode;
  readonly emit: (event: string) => void;
  readonly on: (event: string) => unknown;
}

/**
 * Apply a component's declared AI prop aliases to a props bag: for each
 * `{ alias: canonical }` entry, copy the alias value onto the canonical prop
 * when the canonical is absent. Adapters therefore read only canonical prop
 * names — changing a declared alias changes real behaviour. Array-of-object
 * props are validated at the seam by `withSchemaValidation` against the generated
 * Zod schema, so a malformed element renders a fallback instead of reaching an
 * adapter — which is why the adapters no longer need `?? []` fallbacks.
 */
function applyAliases(name: string, props: unknown): unknown {
  const aliases = catalogMeta[name]?.aliases;
  if (!aliases || props === null || typeof props !== "object") return props;
  const source = props as Record<string, unknown>;
  let next: Record<string, unknown> | undefined;
  for (const [alias, canonical] of Object.entries(aliases)) {
    if (source[canonical] === undefined && source[alias] !== undefined) {
      next ??= { ...source };
      next[canonical] = source[alias];
    }
  }
  return next ?? props;
}

/**
 * Wrap every adapter so declared aliases are normalized at the seam, before the
 * adapter runs. Rebuilds the map structurally, preserving keys and adapters.
 */
function withAliasNormalization<T extends Record<string, AdapterFn>>(adapters: T): T {
  const wrapped: Record<string, AdapterFn> = {};
  for (const [name, adapter] of Object.entries<AdapterFn>(adapters)) {
    wrapped[name] = (context) => adapter({ ...context, props: applyAliases(name, context.props) });
  }
  // The structural rebuild erases the literal's per-key types; re-assert the
  // caller's shape so defineRegistry keeps checking each adapter against its
  // catalog key.
  return wrapped as unknown as T;
}

/**
 * Subtle, accessible placeholder rendered at the seam when an element's
 * normalized props fail schema validation. Keeping the failure here isolates it
 * to the single element instead of letting an adapter dereference a missing
 * array prop and throw — which would otherwise blank the whole preview.
 */
function SeamFallback({ name }: { name: string }): ReactNode {
  return (
    <span
      role="note"
      data-rialto-seam-fallback={name}
      style={{
        color: "var(--rialto-text-tertiary)",
        fontSize: "var(--rialto-text-xs)",
      }}
    >
      Component could not be displayed
    </span>
  );
}

/**
 * Truncate top-level string props that exceed the component's declared
 * `charLimits`, ending them with "…". Models routinely overshoot these limits;
 * a slightly shortened title beats dropping the whole element to the fallback.
 */
function clampToCharLimits(name: string, props: unknown): unknown {
  const limits = catalogMeta[name]?.charLimits;
  if (!limits || props === null || typeof props !== "object") return props;
  const source = props as Record<string, unknown>;
  let next: Record<string, unknown> | undefined;
  for (const [prop, max] of Object.entries(limits)) {
    const value = source[prop];
    if (typeof value === "string" && value.length > max) {
      next ??= { ...source };
      next[prop] = `${value.slice(0, max - 1).trimEnd()}…`;
    }
  }
  return next ?? props;
}

/**
 * Wrap every adapter so its alias-normalized props are validated against the
 * matching generated Zod schema before the adapter runs. On success the adapter
 * is invoked unchanged; on failure a per-element {@link SeamFallback} is rendered
 * instead, so a malformed or incomplete element degrades on its own rather than
 * throwing. Components without a generated schema pass through unchanged.
 *
 * Compose as `withAliasNormalization(withSchemaValidation(...))` so props are
 * alias-normalized first, then validated, then handed to the adapter.
 */
/**
 * The slice of a Zod object schema the seam uses to make a slot's words optional.
 * `generatedSchemas` is a union of distinct object schemas, on which `.partial(mask)`
 * does not typecheck; this file deliberately imports no Zod to name the type.
 */
interface Masked {
  partial(mask: { children: true }): { safeParse(value: unknown): { success: boolean } };
}

function withSchemaValidation<T extends Record<string, AdapterFn>>(adapters: T): T {
  const wrapped: Record<string, AdapterFn> = {};
  for (const [name, adapter] of Object.entries<AdapterFn>(adapters)) {
    const schema = generatedSchemas[name as keyof typeof generatedSchemas];
    if (!schema) {
      wrapped[name] = adapter;
      continue;
    }
    // A slot component's words are required only when it has no child elements:
    // with child elements, those are its content (review of #7462).
    // Only a slot component renders child elements; anything else (Tag) still
    // needs its words even when the model nests elements under it.
    const hasSlot = (catalogMeta[name]?.slots?.length ?? 0) > 0;
    const withoutWords =
      hasSlot && "children" in schema.shape
        ? (schema as unknown as Masked).partial({ children: true })
        : schema;
    wrapped[name] = (context) => {
      const clamped = {
        ...context,
        props: clampToCharLimits(name, context.props),
      };
      const hasChildElements = Children.count(context.children) > 0;
      const check = hasChildElements ? withoutWords : schema;
      if (check.safeParse(clamped.props).success) return adapter(clamped);
      // A leaf slot component whose only fault is missing words has nothing to
      // show, so drop it rather than show the fallback (chat batch 8, F28). The
      // hidden marker keeps the model's miss countable in live audits.
      if (
        !hasChildElements &&
        withoutWords !== schema &&
        withoutWords.safeParse(clamped.props).success
      ) {
        return <span hidden data-rialto-seam-dropped={name} />;
      }
      return <SeamFallback name={name} />;
    };
  }
  // The structural rebuild erases the literal's per-key types; re-assert the
  // caller's shape so defineRegistry keeps checking each adapter against its
  // catalog key.
  return wrapped as unknown as T;
}

export const { registry, handlers, executeAction } = defineRegistry(catalog, {
  components: withAliasNormalization(
    withSchemaValidation({
      // ── Layout ────────────────────────────────────────────────────
      Stack: ({ props, children }: any) => {
        // A row of peer cards (pricing tiers) is content-sized flex, so three
        // cards wrap 2+1 in the playground's preview column. Share the row
        // once there are three or more children. Two children stay flex.
        const shareRow = props.direction === "row" && Children.count(children) >= 3;
        const style: CSSProperties | undefined = shareRow
          ? {
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 12rem), 1fr))",
              inlineSize: "100%",
            }
          : undefined;
        return (
          <Stack
            direction={props.direction}
            gap={props.gap}
            align={props.align}
            justify={props.justify}
            wrap={props.wrap}
            style={style}
          >
            {children}
          </Stack>
        );
      },

      Card: ({ props, children }: any) => (
        <Card
          variant={props.variant}
          tilt={props.tilt}
          title={props.title}
          subtitle={props.subtitle}
        >
          {children}
        </Card>
      ),

      Divider: ({ props }: any) => <Divider orientation={props.orientation} label={props.label} />,

      AspectRatio: ({ props, children }: any) => (
        <AspectRatio ratio={props.ratio}>{children}</AspectRatio>
      ),

      // ── Typography ────────────────────────────────────────────────
      Text: ({ props, children }: any) => (
        <Text
          variant={props.variant}
          color={props.color}
          align={props.align}
          as={props.as}
          mono={props.mono}
          truncate={props.truncate}
        >
          {slotOr(children, props.children)}
        </Text>
      ),

      Badge: ({ props, children }: any) => (
        <Badge variant={props.variant} size={props.size} dot={props.dot}>
          {slotOr(children, props.children)}
        </Badge>
      ),

      SourceChip: typed<ComponentProps<typeof SourceChip>>(({ props }) => (
        <SourceChip n={props.n} label={props.label} href={props.href} />
      )),

      Avatar: ({ props }: any) => (
        <Avatar
          src={props.src}
          alt={props.alt}
          name={props.name}
          size={props.size}
          status={props.status}
          title={props.title}
        />
      ),

      // ── Forms ─────────────────────────────────────────────────────
      // The `label` alias is declared in Button.catalog.ts as an alias for the
      // `children` slot; the seam normalizes it onto `props.children`, so the
      // adapter falls back to `props.children` when no slot children are given.
      Button: ({ props, children, emit }: any) => (
        <Button
          variant={props.variant}
          size={props.size}
          disabled={props.disabled}
          onClick={() => emit("press")}
        >
          {slotOr(children, props.children)}
        </Button>
      ),

      // IconButton is a labelled, icon-only Button. The registry seam
      // (`withSchemaValidation`) validates its props against the generated Zod
      // schema before this adapter runs, so the shape is guaranteed here; the cast
      // narrows the untyped props bag (mirrors the GuestCards renderer, avoiding an
      // `any` here).
      IconButton: ({ props, emit }: { props: unknown; emit: (event: string) => void }) => {
        const p = props as {
          icon?: string;
          "aria-label": string;
          variant?: "primary" | "secondary" | "ghost";
          size?: "sm" | "md" | "lg";
        };
        return (
          <IconButton
            icon={p.icon ?? "×"}
            aria-label={p["aria-label"]}
            variant={p.variant}
            size={p.size}
            onClick={() => emit("press")}
          />
        );
      },

      Input: ({ props }: any) => (
        <Input
          label={props.label}
          hint={props.hint}
          error={props.error}
          type={props.type}
          placeholder={props.placeholder}
          disabledReason={props.disabledReason}
          showOptional={props.showOptional}
        />
      ),

      Select: typed(({ props, emit }: AdapterArgs<ComponentProps<typeof Select>>) => (
        <SelectAdapter props={props} emit={emit} />
      )),

      // Combobox mirrors Select but adds multi-select. The registry seam
      // (`withSchemaValidation`) validates its props before this adapter runs.
      Combobox: typed(({ props, emit }: AdapterArgs<ComboboxSpecProps>) => (
        <ComboboxAdapter props={props} emit={emit} />
      )),

      Toggle: typed(({ props, emit }: AdapterArgs<ComponentProps<typeof Toggle>>) => (
        <ToggleAdapter props={props} emit={emit} />
      )),

      Checkbox: typed(({ props, emit }: AdapterArgs<ComponentProps<typeof Checkbox>>) => (
        <CheckboxAdapter props={props} emit={emit} />
      )),

      // ── Navigation ────────────────────────────────────────────────
      // Rialto Tabs uses `tabs` (Tab[]) and `defaultTab` props. The AI-facing
      // `items` / `defaultValue` aliases are declared in Tabs.catalog.ts and
      // normalized at the seam (see withAliasNormalization), so this adapter
      // reads only the canonical props.
      Tabs: typed(({ props }: AdapterArgs<ComponentProps<typeof Tabs>>) => (
        <TabsAdapter props={props} />
      )),

      Breadcrumb: ({ props }: any) => <Breadcrumb items={props.items} maxItems={props.maxItems} />,

      NavigationMenu: ({ props }: any) => <NavigationMenu items={props.items} />,

      // ── Feedback ──────────────────────────────────────────────────
      Alert: ({ props, children, emit }: any) => (
        <Alert
          variant={props.variant}
          title={props.title}
          dismissible={props.dismissible}
          onDismiss={props.dismissible ? () => emit("dismiss") : undefined}
        >
          {children}
        </Alert>
      ),

      Banner: ({ props, children, emit }: any) => (
        <Banner
          variant={props.variant}
          dismissible={props.dismissible}
          onDismiss={props.dismissible ? () => emit("dismiss") : undefined}
        >
          {children}
        </Banner>
      ),

      Dialog: ({ props, children, emit }: any) => (
        <Dialog
          open={props.open ?? false}
          onClose={() => emit("close")}
          title={props.title}
          description={props.description}
          role={props.role}
        >
          {children}
        </Dialog>
      ),

      // Drawer mirrors Dialog: `open` is supplied by the host (apps/gen plans it
      // alongside Dialog) and Esc / the close button only emit "close".
      Drawer: typed(
        ({
          props,
          children,
          emit,
        }: AdapterArgs<{
          open?: boolean;
          title?: string;
          description?: string;
          footer?: string;
          side?: "right" | "left" | "bottom";
          size?: "default" | "wide" | "full" | "compact";
        }>) => (
          <Drawer
            open={props.open ?? false}
            onClose={() => emit("close")}
            title={props.title}
            description={props.description}
            footer={props.footer}
            side={props.side}
            size={props.size}
          >
            {children}
          </Drawer>
        )
      ),

      // Popover's `open` and Tooltip's `showOnFocus` are in the generated schemas (they are
      // props of the components) but are deliberately NOT forwarded: a spec has no state store
      // to own `open` (it opens from its trigger, uncontrolled), and Tooltip keeps its
      // accessible default of showing on focus as well as hover.
      // Popover and DropdownMenu take a trigger *element*. A JSON spec carries a
      // label, so the adapter renders that label as the trigger Button.
      Popover: typed(
        ({
          props,
          children,
        }: AdapterArgs<{
          trigger: string;
          title?: string;
          placement?: "top" | "bottom" | "left" | "right";
          solid?: boolean;
        }>) => (
          <Popover
            trigger={<Button variant="secondary">{props.trigger}</Button>}
            title={props.title}
            placement={props.placement}
            solid={props.solid}
          >
            {children}
          </Popover>
        )
      ),

      DropdownMenu: typed(
        ({
          props,
          emit,
        }: AdapterArgs<{
          trigger: string;
          items: MenuEntrySpec[];
          align?: "left" | "right";
          side?: "bottom" | "top";
        }>) => (
          <DropdownMenu
            trigger={<Button variant="secondary">{props.trigger}</Button>}
            items={toMenuEntries(props.items, () => emit("select"))}
            align={props.align}
            side={props.side}
          />
        )
      ),

      // Overlays: `open` is host-supplied (a spec has no state store); the user's choice is
      // emitted as an event. HoverCard and ContextMenu open from their trigger, uncontrolled.
      ConfirmDialog: typed(
        ({
          props,
          emit,
        }: AdapterArgs<{
          open: boolean;
          title: string;
          description?: string;
          confirmLabel?: string;
          cancelLabel?: string;
          variant?: "default" | "destructive";
        }>) => (
          <ConfirmDialog
            {...props}
            onConfirm={() => emit("confirm")}
            onCancel={() => emit("cancel")}
          />
        )
      ),

      CommandPalette: typed(
        ({
          props,
          emit,
        }: AdapterArgs<{
          open: boolean;
          items: { id: string; label: string; group?: string; shortcut?: string[] }[];
          placeholder?: string;
        }>) => (
          <CommandPalette
            open={props.open}
            onOpenChange={(next) => {
              if (!next) emit("close");
            }}
            placeholder={props.placeholder}
            items={props.items.map((item) => ({ ...item, onSelect: () => emit("select") }))}
          />
        )
      ),

      HoverCard: typed(
        ({
          props,
          children,
        }: AdapterArgs<{
          content?: string;
          placement?: "top" | "bottom";
          openDelay?: number;
          closeDelay?: number;
        }>) => (
          <HoverCard {...props} content={props.content ?? null}>
            <span>{children}</span>
          </HoverCard>
        )
      ),

      ContextMenu: typed(({ props, children, emit }: AdapterArgs<{ items: MenuEntrySpec[] }>) => (
        <ContextMenu items={toMenuEntries(props.items, () => emit("select"))}>
          <div>{children}</div>
        </ContextMenu>
      )),

      // System and utility. Host state (theme, active) comes from the spec; actions are events.
      ErrorBoundary: typed(({ children }: AdapterArgs<Record<string, never>>) => (
        <ErrorBoundary>{children}</ErrorBoundary>
      )),

      ThemeToggle: typed(({ props, emit }: AdapterArgs<{ theme: "light" | "dark" }>) => (
        <ThemeToggle theme={props.theme} onToggle={() => emit("toggle")} />
      )),

      DisabledTooltip: typed(
        ({ props, children }: AdapterArgs<{ disabled?: boolean; disabledReason?: string }>) => (
          <DisabledTooltip disabled={props.disabled} disabledReason={props.disabledReason}>
            {children}
          </DisabledTooltip>
        )
      ),

      SplitScreenExit: typed(
        ({ props, children, emit }: AdapterArgs<{ active: boolean; announcement?: string }>) => (
          <SplitScreenExit
            active={props.active}
            announcement={props.announcement}
            onExitComplete={() => emit("exitComplete")}
          >
            {children}
          </SplitScreenExit>
        )
      ),

      Kbd: typed(({ props }: AdapterArgs<{ children: string }>) => <Kbd>{props.children}</Kbd>),

      Tooltip: typed(
        ({
          props,
          children,
        }: AdapterArgs<{
          content?: string;
          placement?: "top" | "bottom" | "left" | "right";
          delay?: number;
        }>) => (
          <Tooltip content={props.content} placement={props.placement} delay={props.delay}>
            {children}
          </Tooltip>
        )
      ),

      // Toast is excluded — see comment at top of file.

      // ── Data Display ──────────────────────────────────────────────
      Skeleton: typed(
        ({
          props,
        }: AdapterArgs<{
          variant?: "rect" | "text" | "circle" | "heading" | "card";
          width?: string | number;
          height?: string | number;
          lines?: number;
          gap?: string | number;
        }>) => (
          <SkeletonGroup>
            <Skeleton {...props} />
          </SkeletonGroup>
        )
      ),

      ScrollArea: typed(({ props, children }: AdapterArgs<{ maxHeight?: string | number }>) => (
        <ScrollArea maxHeight={props.maxHeight}>{children}</ScrollArea>
      )),

      Handshake: typed(
        ({
          props,
        }: AdapterArgs<{
          "aria-label": string;
          stations: string[];
          state?: "idle" | "negotiating" | "settled" | "failed";
          lane?: number;
          size?: "sm" | "md" | "lg";
          showLabels?: boolean;
        }>) => {
          const [first = "", second = "", ...rest] = props.stations;
          return <Handshake {...props} stations={[first, second, ...rest]} />;
        }
      ),

      PinInput: typed(({ props, emit }: AdapterArgs<PinInputSpecProps>) => (
        <PinInputAdapter props={props} emit={emit} />
      )),

      NumberInput: typed(({ props, emit }: AdapterArgs<NumberInputSpecProps>) => (
        <NumberInputAdapter props={props} emit={emit} />
      )),

      DateRangePicker: typed(({ props, emit }: AdapterArgs<DateRangePickerSpecProps>) => (
        <DateRangePickerAdapter props={props} emit={emit} />
      )),

      TextArea: typed(({ props }: AdapterArgs<TextAreaSpecProps>) => <TextArea {...props} />),

      Autocomplete: typed(({ props, emit }: AdapterArgs<AutocompleteSpecProps>) => (
        <Autocomplete
          label={props.label}
          hint={props.hint}
          options={props.options}
          emptyText={props.emptyText}
          disabled={props.disabled}
          disabledReason={props.disabledReason}
          showOptional={props.showOptional}
          onChange={() => emit("change")}
          onSelect={() => emit("select")}
        />
      )),

      Listbox: typed(
        ({ props, emit }: AdapterArgs<Omit<ComponentProps<typeof Listbox>, "onValueChange">>) => (
          <Listbox {...props} onValueChange={() => emit("change")} />
        )
      ),

      InputGroup: ({ children }: { children?: ReactNode }) => <InputGroup>{children}</InputGroup>,

      Collapsible: typed(({ props, children }: AdapterArgs<CollapsibleSpecProps>) => (
        <CollapsibleAdapter props={props}>{children}</CollapsibleAdapter>
      )),

      SegmentedControl: typed(({ props, emit }: AdapterArgs<SegmentedControlSpecProps>) => (
        <SegmentedControlAdapter props={props} emit={emit} />
      )),

      Slider: typed(({ props, emit }: AdapterArgs<SliderSpecProps>) => (
        <SliderAdapter props={props} emit={emit} />
      )),

      Pagination: typed(({ props, emit }: AdapterArgs<PaginationSpecProps>) => (
        <PaginationAdapter props={props} emit={emit} />
      )),

      Progress: typed(
        ({
          props,
        }: AdapterArgs<{
          value?: number;
          label?: string;
          showValue?: boolean;
          size?: "sm" | "md" | "lg";
          announce?: boolean;
        }>) => <Progress {...props} />
      ),

      TagsInput: typed(
        ({ props, emit }: AdapterArgs<Omit<ComponentProps<typeof TagsInput>, "onValueChange">>) => (
          <TagsInput {...props} onValueChange={() => emit("change")} />
        )
      ),
      FileUpload: typed(
        ({
          props,
          emit,
        }: AdapterArgs<Omit<ComponentProps<typeof FileUpload>, "onFilesChange">>) => (
          <FileUpload {...props} onFilesChange={() => emit("change")} />
        )
      ),
      ImageUpload: typed(({ props, emit }: AdapterArgs<ImageUploadSpecProps>) => (
        <ImageUploadAdapter props={props} emit={emit} />
      )),
      Tree: typed(({ props, emit }: AdapterArgs<Omit<ComponentProps<typeof Tree>, "onSelect">>) => (
        <Tree {...props} onSelect={() => emit("select")} />
      )),

      Meter: typed(
        ({
          props,
        }: AdapterArgs<{
          value?: number | null;
          min?: number;
          max?: number;
          label?: string;
          variant?: "default" | "accent" | "success" | "error";
          showValue?: boolean;
          size?: "sm" | "md";
        }>) => <Meter {...props} value={props.value ?? null} />
      ),

      Steps: typed(
        ({
          props,
        }: AdapterArgs<{
          steps: { label: string; description?: string }[];
          currentStep: number;
          orientation?: "horizontal" | "vertical";
          compact?: boolean;
          announce?: boolean;
        }>) => <Steps {...props} />
      ),

      Table: ({ props }: any) => (
        <Table
          columns={props.columns}
          data={props.data}
          rowKey={rowIdentity(props.data)}
          density={props.density}
          striped={props.striped}
        />
      ),

      // DataTable mirrors Table but adds sorting + selection. The registry seam
      // (`withSchemaValidation`) validates its props before this adapter runs; the
      // cast narrows the untyped props bag (mirrors IconButton, avoiding an `any`).
      DataTable: ({ props }: { props: unknown }) => {
        const p = props as {
          columns: {
            key: string;
            header: string;
            sortable?: boolean;
            align?: "left" | "center" | "right";
            width?: string;
            rowHeader?: boolean;
          }[];
          data: Record<string, unknown>[];
          density?: "compact" | "default" | "spacious";
          striped?: boolean;
          emptyMessage?: string;
          label?: string;
          selectionMode?: "single" | "multiple";
        };
        return (
          <DataTable
            columns={p.columns}
            data={p.data}
            rowKey={rowIdentity(p.data)}
            density={p.density}
            striped={p.striped}
            emptyMessage={p.emptyMessage}
            label={p.label}
            selectionMode={p.selectionMode}
          />
        );
      },

      DataList: ({ props }: any) => (
        <DataList items={props.items} orientation={props.orientation} striped={props.striped} />
      ),

      // The registry seam (`withSchemaValidation`) validates these four against the
      // generated Zod schemas before the adapter runs, so each cast below narrows
      // a guaranteed shape (mirrors the GuestCards renderer, avoiding an `any`).
      BarChart: ({ props }: { props: unknown }) => {
        const p = props as { label: string; data: { label: string; value: number | string }[] };
        return <BarChart label={p.label} data={p.data} />;
      },

      Stat: ({ props }: { props: unknown }) => {
        const p = props as Pick<StatProps, "label" | "trend" | "size" | "announce"> & {
          value: string | number;
          delta?: string | number;
        };
        return (
          <Stat
            value={String(p.value)}
            label={p.label}
            delta={p.delta === undefined ? undefined : String(p.delta)}
            trend={p.trend}
            size={p.size}
            announce={p.announce}
          />
        );
      },

      StatusLED: ({ props }: { props: unknown }) => {
        const p = props as Pick<StatusLEDProps, "variant" | "pulse" | "label">;
        // StatusLED's own label is only an aria-label, which in a generated list
        // left staff a column of unnamed dots (live batch 7). Show the label as
        // text beside the light, which then stays decorative so it's read once.
        if (!p.label) return <StatusLED variant={p.variant} pulse={p.pulse} />;
        return (
          <Stack direction="row" gap="xs" align="center">
            <StatusLED variant={p.variant} pulse={p.pulse} />
            <Text variant="body">{p.label}</Text>
          </Stack>
        );
      },

      // Tag's dismiss/click/select behaviour needs callbacks a static spec can't
      // carry, so only its text and variant render.
      Tag: ({ props }: { props: unknown }) => {
        const p = props as Pick<TagProps, "children" | "variant">;
        return <Tag variant={p.variant}>{p.children}</Tag>;
      },

      Timeline: ({ props }: { props: unknown }) => {
        const p = props as {
          events: (Omit<TimelineProps["events"][number], "title" | "status"> & {
            title?: string;
            status?: string;
          })[];
          compact?: boolean;
        };
        const events = p.events.flatMap(({ title, status, ...event }) =>
          title === undefined
            ? []
            : [
                status && isTimelineStatus(status)
                  ? { ...event, title, status }
                  : { ...event, title },
              ]
        );
        return <Timeline events={events} compact={p.compact} />;
      },

      // A row missing time, partySize or status is dropped; the whole element
      // falls back only when no row survives.
      ReservationList: ({ props }: { props: unknown }) => {
        const p = props as { reservations: Record<string, unknown>[] };
        const reservations = usableReservations(p.reservations);
        return reservations.length > 0 ? (
          <ReservationList reservations={reservations} />
        ) : (
          <SeamFallback name="ReservationList" />
        );
      },

      // Blank times are dropped and an empty list shows the no-open-times line;
      // the element falls back only when the date line (date, partySize) is missing.
      TimeSlots: ({ props }: { props: unknown }) => {
        const p = props as { date: unknown; partySize: unknown; times: unknown[] };
        const partySize = toPartySize(p.partySize);
        return isFilled(p.date) && partySize !== undefined ? (
          <TimeSlots date={p.date} partySize={partySize} times={p.times.filter(isFilled)} />
        ) : (
          <SeamFallback name="TimeSlots" />
        );
      },

      // A card missing name, visits or risk is dropped; the whole element falls
      // back only when no card survives.
      GuestCards: ({ props }: { props: unknown }) => {
        const p = props as { guests: Record<string, unknown>[] };
        const guests = usableGuests(p.guests);
        return guests.length > 0 ? (
          <GuestCards guests={guests} />
        ) : (
          <SeamFallback name="GuestCards" />
        );
      },

      // EmptyState uses `heading`; the `title` alias is declared in
      // EmptyState.catalog.ts and normalized at the seam (see withAliasNormalization).
      EmptyState: ({ props, children }: any) => (
        <EmptyState
          illustration="rialto-demo"
          heading={props.heading}
          description={props.description}
        >
          {children}
        </EmptyState>
      ),

      Accordion: ({ props }: any) => <Accordion items={props.items} multiple={props.multiple} />,

      // DepartureBoard cycles a string[] of phrases. The `phrases` array shape is
      // declared in DepartureBoard.catalog.ts propSchemas; the registry seam
      // (`withSchemaValidation`) validates it against the generated Zod schema
      // before this adapter runs; the cast narrows the untyped props bag (mirrors
      // the GuestCards renderer).
      DepartureBoard: ({ props }: { props: unknown }) => {
        const p = props as {
          phrases: string[];
          holdMs?: number;
          flipInterval?: number;
          cascadeDelay?: number;
          charset?: DepartureBoardProps["charset"];
          size?: DepartureBoardProps["size"];
          length?: number;
        };
        return (
          <DepartureBoard
            phrases={p.phrases}
            holdMs={p.holdMs}
            flipInterval={p.flipInterval}
            cascadeDelay={p.cascadeDelay}
            charset={p.charset}
            size={p.size}
            length={p.length}
          />
        );
      },

      // ── App Shell ─────────────────────────────────────────────────
      Sidebar: ({ props }: any) => <Sidebar items={props.items} collapsed={props.collapsed} />,

      // AppBar uses named slots `logo` and `actions` instead of children.
      AppBar: ({ props }: any) => (
        <AppBar
          glass={props.glass}
          height={props.height}
          logo={props.logo}
          actions={props.actions}
        />
      ),

      Footer: ({ props, children }: any) => <Footer variant={props.variant}>{children}</Footer>,

      // Navigation and page structure (#9519). Slot-like props (logo, actions, meta, footer)
      // arrive as plain text from a spec, which is a valid node.
      Navbar: typed(({ props }: AdapterArgs<ComponentProps<typeof Navbar>>) => (
        <Navbar
          logo={props.logo}
          user={props.user}
          links={props.links}
          footer={props.footer}
          label={props.label}
        />
      )),

      GlobalNav: typed(({ props }: AdapterArgs<ComponentProps<typeof GlobalNav>>) => (
        <GlobalNav
          currentApp={props.currentApp}
          currentPath={props.currentPath}
          theme={props.theme}
          mobileMenuOpen={props.mobileMenuOpen}
        />
      )),

      PageHeader: typed(({ props, children }: AdapterArgs<ComponentProps<typeof PageHeader>>) => (
        <PageHeader
          title={props.title}
          headingLevel={props.headingLevel}
          breadcrumbs={props.breadcrumbs}
          breadcrumbLabel={props.breadcrumbLabel}
          actions={props.actions}
          meta={props.meta}
        >
          {children}
        </PageHeader>
      )),

      Heading: typed(({ props, children }: AdapterArgs<ComponentProps<typeof Heading>>) => (
        <Heading
          level={props.level}
          size={props.size}
          color={props.color}
          align={props.align}
          truncate={props.truncate}
        >
          {slotOr(children, props.children)}
        </Heading>
      )),

      Hero: typed(({ props }: AdapterArgs<ComponentProps<typeof Hero>>) => (
        <Hero
          eyebrow={props.eyebrow}
          title={props.title}
          subtitle={props.subtitle}
          actions={props.actions}
          minHeight={props.minHeight}
          showDivider={props.showDivider}
        />
      )),

      PaymentCard: typed(({ props }: AdapterArgs<ComponentProps<typeof PaymentCard>>) => (
        <PaymentCard
          cardNumber={props.cardNumber}
          cardholderName={props.cardholderName}
          expiry={props.expiry}
          network={props.network}
          status={props.status}
          statusLabel={props.statusLabel}
          policySummary={props.policySummary}
          variant={props.variant}
        />
      )),

      LoyaltyCard: typed(({ props }: AdapterArgs<ComponentProps<typeof LoyaltyCard>>) => (
        <LoyaltyCard
          venueName={props.venueName}
          logoUrl={props.logoUrl}
          memberName={props.memberName}
          tier={props.tier}
          points={props.points}
          visits={props.visits}
          memberId={props.memberId}
          perks={props.perks}
          pattern={props.pattern}
        />
      )),
    })
  ),

  actions: {
    validateForm: async (_params: any, _setState: any) => {
      // Validation is handled client-side by the ValidationProvider context.
      // This action stub allows AI-generated specs to declare validateForm bindings.
    },
    navigate: async (params: any, _setState: any) => {
      const path = params?.path;
      if (path && typeof path === "string") {
        window.location.href = path;
      }
    },
  },
});
