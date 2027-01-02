/**
 * Fixture map for the discovery-driven accessibility test matrix.
 *
 * Each entry provides:
 *   - `element`: a React element with the minimum props required to render
 *     without errors so axe-core has valid markup to analyze.
 *
 * When a component cannot be meaningfully axe-tested in jsdom (e.g. relies on
 * canvas, portal-only audio, or is purely a provider with no visual output),
 * add it to SKIPPED_COMPONENTS with a reason string instead.
 *
 * Naming convention: keys match exactly the export name from
 * `src/components/index.ts`. The guard test in a11y-matrix.test.tsx enforces
 * that every barrel export appears in one of the two maps.
 */
import type { ReactElement } from "react";

import { Accordion } from "../../components/Accordion/Accordion";
import { Alert } from "../../components/Alert/Alert";
import { AppBar } from "../../components/AppBar/AppBar";
import { AspectRatio } from "../../components/AspectRatio/AspectRatio";
import { Autocomplete } from "../../components/Autocomplete/Autocomplete";
import { Avatar } from "../../components/Avatar/Avatar";
import { Badge } from "../../components/Badge/Badge";
import { Banner } from "../../components/Banner/Banner";
import { BarChart } from "../../components/BarChart/BarChart";
import { Breadcrumb } from "../../components/Breadcrumb/Breadcrumb";
import { Button } from "../../components/Button/Button";
import { CopyButton } from "../../components/CopyButton/CopyButton";
import { Calendar } from "../../components/Calendar/Calendar";
import { Card } from "../../components/Card/Card";
import {
  Chalkboard,
  ChalkboardSection,
  ChalkboardItem,
} from "../../components/Chalkboard/Chalkboard";
import { ChatPanel } from "../../components/ChatPanel/ChatPanel";
import { AgentActivity } from "../../components/AgentActivity/AgentActivity";
import { AgentMark } from "../../components/AgentMark/AgentMark";
import { PlanPreview } from "../../components/PlanPreview/PlanPreview";
import { ContextChip } from "../../components/ContextChip/ContextChip";
import { UndoToast } from "../../components/UndoToast/UndoToast";
import { AgentLabel } from "../../components/AgentLabel/AgentLabel";
import { Checkbox } from "../../components/Checkbox/Checkbox";
import { Collapsible } from "../../components/Collapsible/Collapsible";
import { Combobox } from "../../components/Combobox/Combobox";
import { CommandPalette } from "../../components/CommandPalette/CommandPalette";
import { ConfirmDialog } from "../../components/ConfirmDialog/ConfirmDialog";
import { ContextMenu } from "../../components/ContextMenu/ContextMenu";
import { Champagne } from "../../components/Champagne/Champagne";
import { DustMotes } from "../../components/DustMotes/DustMotes";
import { Fireflies } from "../../components/Fireflies/Fireflies";
import { Steam } from "../../components/Steam/Steam";
import { Constellation } from "../../components/Constellation/Constellation";
import { Contour } from "../../components/Contour/Contour";
import { DataList } from "../../components/DataList/DataList";
import { DataTable } from "../../components/DataTable/DataTable";
import { DatePicker } from "../../components/DatePicker/DatePicker";
import { DateRange } from "../../components/DateRange/DateRange";
import { DateRangePicker } from "../../components/DateRangePicker/DateRangePicker";
import { DepartureBoard } from "../../components/DepartureBoard/DepartureBoard";
import { Dialog } from "../../components/Dialog/Dialog";
import { DisabledTooltip } from "../../components/DisabledTooltip/DisabledTooltip";
import { Divider } from "../../components/Divider/Divider";
import { Drawer } from "../../components/Drawer/Drawer";
import { DropdownMenu } from "../../components/DropdownMenu/DropdownMenu";
import { Ember } from "../../components/Ember/Ember";
import { EmptyState } from "../../components/EmptyState/EmptyState";
import { ErrorBoundary } from "../../components/ErrorBoundary/ErrorBoundary";
import { FlipDot } from "../../components/FlipDot/FlipDot";
import { Footer } from "../../components/Footer/Footer";
import { PromptStarters } from "../../components/PromptStarters/PromptStarters";
import { FollowUpChips } from "../../components/FollowUpChips/FollowUpChips";
import { ChoiceCard } from "../../components/ChoiceCard/ChoiceCard";
import { ChatHistory } from "../../components/ChatHistory/ChatHistory";
import { Form } from "../../components/Form/Form";
import { FormField } from "../../components/FormField/FormField";
import { GlobalNav } from "../../components/GlobalNav/GlobalNav";
import { GuestCards } from "../../components/GuestCards/GuestCards";
import { Handshake } from "../../components/Handshake/Handshake";
import { HospitalityScene } from "../../components/HospitalityScene/HospitalityScene";
import { TiltCard } from "../../components/TiltCard/TiltCard";
import { PaymentCard } from "../../components/PaymentCard/PaymentCard";
import { LoyaltyCard } from "../../components/LoyaltyCard/LoyaltyCard";
import { PaperFold } from "../../components/PaperFold/PaperFold";
import { PaperTicket } from "../../components/PaperTicket/PaperTicket";
import { PaperStamp } from "../../components/PaperStamp/PaperStamp";
import { PaperEnvelope } from "../../components/PaperEnvelope/PaperEnvelope";
import { StickerPeel } from "../../components/StickerPeel/StickerPeel";
import { PaperLoader } from "../../components/PaperLoader/PaperLoader";
import { KitchenTimerLoader } from "../../components/KitchenTimerLoader/KitchenTimerLoader";
import { PaperReceipt } from "../../components/PaperReceipt/PaperReceipt";
import { PaperTear } from "../../components/PaperTear/PaperTear";
import { Heading } from "../../components/Heading/Heading";
import { Hero } from "../../components/Hero/Hero";
import { HoverCard } from "../../components/HoverCard/HoverCard";
import { IconButton } from "../../components/IconButton/IconButton";
import { FileUpload } from "../../components/FileUpload/FileUpload";
import { ImageUpload } from "../../components/ImageUpload/ImageUpload";
import { Input } from "../../components/Input/Input";
import { InputGroup } from "../../components/InputGroup/InputGroup";
import { Kbd } from "../../components/Kbd/Kbd";
import { SourceChip } from "../../components/SourceChip/SourceChip";
import { Letterboard } from "../../components/Letterboard/Letterboard";
import { Meter } from "../../components/Meter/Meter";
import { Navbar } from "../../components/Navbar/Navbar";
import { NavigationMenu } from "../../components/NavigationMenu/NavigationMenu";
import { NeonSign } from "../../components/NeonSign/NeonSign";
import { NumberInput } from "../../components/NumberInput/NumberInput";
import { PageHeader } from "../../components/PageHeader/PageHeader";
import { Pagination } from "../../components/Pagination/Pagination";
import { PinInput } from "../../components/PinInput/PinInput";
import { Popover } from "../../components/Popover/Popover";
import { Progress, Spinner } from "../../components/Progress/Progress";
import { ReservationList } from "../../components/ReservationList/ReservationList";
import { ScrollArea } from "../../components/ScrollArea/ScrollArea";
import { SegmentedControl } from "../../components/SegmentedControl/SegmentedControl";
import { Select } from "../../components/Select/Select";
import { Sidebar } from "../../components/Sidebar/Sidebar";
import { SilkFlow } from "../../components/SilkFlow/SilkFlow";
import { Skeleton, SkeletonGroup } from "../../components/Skeleton/Skeleton";
import { Slider } from "../../components/Slider/Slider";
import { SplitFlap } from "../../components/SplitFlap/SplitFlap";
import { SplitScreenExit } from "../../components/SplitScreenExit/SplitScreenExit";
import { Stack } from "../../components/Stack/Stack";
import { Stat } from "../../components/Stat/Stat";
import { StatusLED } from "../../components/StatusLED/StatusLED";
import { Steps } from "../../components/Steps/Steps";
import { Wizard } from "../../components/Wizard/Wizard";
import { Table } from "../../components/Table/Table";
import { Tabs } from "../../components/Tabs/Tabs";
import { Tag } from "../../components/Tag/Tag";
import { TagsInput } from "../../components/TagsInput/TagsInput";
import { TapeChart } from "../../components/TapeChart/TapeChart";
import { Text } from "../../components/Text/Text";
import { TextArea } from "../../components/TextArea/TextArea";
import { ThemeToggle } from "../../components/ThemeToggle/ThemeToggle";
import { TimePicker } from "../../components/TimePicker/TimePicker";
import { Timeline } from "../../components/Timeline/Timeline";
import { Listbox } from "../../components/Listbox/Listbox";
import { TimeSlots } from "../../components/TimeSlots/TimeSlots";
import { ToastProvider } from "../../components/Toast/Toast";
import { Toggle } from "../../components/Toggle/Toggle";
import { Toolbar } from "../../components/Toolbar/Toolbar";
import { VisuallyHidden } from "../../components/VisuallyHidden/VisuallyHidden";
import { Tooltip } from "../../components/Tooltip/Tooltip";
import { Tree } from "../../components/Tree/Tree";
import { WatchLoader } from "../../components/WatchLoader/WatchLoader";

// ── Types ────────────────────────────────────────────────────────────────

export interface ComponentFixture {
  /** Rendered element passed to axe-core. */
  readonly element: ReactElement;
}

/**
 * Union of all known barrel export names.
 * The guard test uses this to verify the fixture map is complete.
 */
export type BarrelExportName =
  | "Accordion"
  | "AgentActivity"
  | "AgentMark"
  | "PlanPreview"
  | "Alert"
  | "AppBar"
  | "AspectRatio"
  | "Autocomplete"
  | "Avatar"
  | "Badge"
  | "Banner"
  | "BarChart"
  | "Breadcrumb"
  | "Button"
  | "CopyButton"
  | "Calendar"
  | "Card"
  | "Chalkboard"
  | "ChatPanel"
  | "AgentLabel"
  | "ContextChip"
  | "UndoToast"
  | "Checkbox"
  | "Collapsible"
  | "Combobox"
  | "CommandPalette"
  | "ConfirmDialog"
  | "ContextMenu"
  | "Champagne"
  | "DustMotes"
  | "Fireflies"
  | "Steam"
  | "Constellation"
  | "Contour"
  | "DataList"
  | "DataTable"
  | "DatePicker"
  | "DateRange"
  | "DateRangePicker"
  | "DepartureBoard"
  | "Dialog"
  | "DisabledTooltip"
  | "Divider"
  | "Drawer"
  | "DropdownMenu"
  | "Ember"
  | "EmptyState"
  | "ErrorBoundary"
  | "FlipDot"
  | "Footer"
  | "PromptStarters"
  | "FollowUpChips"
  | "ChoiceCard"
  | "ChatHistory"
  | "Form"
  | "FormField"
  | "GlobalNav"
  | "GuestCards"
  | "Handshake"
  | "HospitalityScene"
  | "TiltCard"
  | "PaymentCard"
  | "LoyaltyCard"
  | "PaperFold"
  | "PaperTicket"
  | "PaperStamp"
  | "PaperEnvelope"
  | "StickerPeel"
  | "PaperLoader"
  | "KitchenTimerLoader"
  | "PaperReceipt"
  | "PaperTear"
  | "Heading"
  | "Hero"
  | "HoverCard"
  | "IconButton"
  | "FileUpload"
  | "ImageUpload"
  | "Input"
  | "InputGroup"
  | "Kbd"
  | "SourceChip"
  | "Letterboard"
  | "Meter"
  | "Navbar"
  | "NavigationMenu"
  | "NeonSign"
  | "NumberInput"
  | "PageHeader"
  | "Pagination"
  | "PinInput"
  | "Popover"
  | "Progress"
  | "ReservationList"
  | "ScrollArea"
  | "SegmentedControl"
  | "Select"
  | "Sidebar"
  | "SilkFlow"
  | "Skeleton"
  | "Slider"
  | "Spinner"
  | "SplitFlap"
  | "SplitScreenExit"
  | "Stack"
  | "Stat"
  | "StatusLED"
  | "Steps"
  | "Wizard"
  | "Table"
  | "Tabs"
  | "Tag"
  | "TagsInput"
  | "TapeChart"
  | "Text"
  | "TextArea"
  | "ThemeToggle"
  | "TimePicker"
  | "Timeline"
  | "Listbox"
  | "TimeSlots"
  | "Toast"
  | "Toggle"
  | "Toolbar"
  | "Tooltip"
  | "Tree"
  | "VisuallyHidden"
  | "WatchLoader";

// ── Helpers ──────────────────────────────────────────────────────────────

const noop = () => {};

// ── Fixture map ──────────────────────────────────────────────────────────

/**
 * Maps each component name to its minimum viable axe fixture.
 * Keys must exactly match barrel export names.
 */
export const COMPONENT_FIXTURES: Record<string, ComponentFixture> = {
  Calendar: {
    element: <Calendar value="2024-06-15" onChange={noop} />,
  },
  DatePicker: {
    element: <DatePicker label="Date" value={null} onChange={noop} />,
  },
  DateRange: {
    element: <DateRange value={{ start: "2024-06-10", end: "2024-06-15" }} onChange={noop} />,
  },
  DateRangePicker: {
    element: (
      <DateRangePicker
        label="Dates"
        value={{ start: "2024-06-10", end: "2024-06-15" }}
        onChange={noop}
      />
    ),
  },
  Accordion: {
    element: (
      <Accordion
        items={[
          { id: "1", title: "Section 1", content: "Content 1" },
          { id: "2", title: "Section 2", content: "Content 2" },
        ]}
      />
    ),
  },

  Alert: {
    element: <Alert>Something happened</Alert>,
  },

  AppBar: {
    element: <AppBar logo="Rialto" />,
  },

  AspectRatio: {
    element: (
      <AspectRatio ratio={16 / 9}>
        <div>Content</div>
      </AspectRatio>
    ),
  },

  Autocomplete: {
    element: (
      <Autocomplete
        label="Country"
        options={[
          { label: "United States", value: "US" },
          { label: "Canada", value: "CA" },
        ]}
      />
    ),
  },

  Avatar: {
    element: <Avatar name="Ada Lovelace" />,
  },

  Badge: {
    element: <Badge>New</Badge>,
  },

  BarChart: {
    element: (
      <BarChart
        label="Revenue trend"
        data={[
          { label: "Jan", value: "$18.2k" },
          { label: "Feb", value: "$19.9k" },
        ]}
      />
    ),
  },

  Banner: {
    element: <Banner>System update available</Banner>,
  },

  Breadcrumb: {
    element: (
      <Breadcrumb
        items={[
          { label: "Home", href: "/" },
          { label: "Products", href: "/products" },
        ]}
      />
    ),
  },

  Button: {
    element: <Button>Click me</Button>,
  },

  CopyButton: {
    element: <CopyButton value="RES-4821" label="Copy confirmation code" />,
  },

  Card: {
    element: <Card title="Title">Card content</Card>,
  },

  AgentActivity: {
    element: (
      <AgentActivity
        steps={[
          { id: "1", label: "Looked up the bookings", status: "done" },
          { id: "2", label: "Checking tables", status: "running" },
          { id: "3", label: "Moving the booking", status: "failed", detail: "Table taken." },
        ]}
      />
    ),
  },

  PlanPreview: {
    element: (
      <PlanPreview
        steps={[
          { id: "a", label: "Find the 7pm bookings" },
          { id: "b", label: "Move them to 8pm" },
        ]}
        onProceed={() => {}}
        onEdit={() => {}}
        onCancel={() => {}}
      />
    ),
  },

  ChatPanel: {
    // In-memory stream adapter: renders with no transport (nothing sends in axe).
    element: (
      <ChatPanel
        standalone
        onClose={() => {}}
        api="/api/agent"
        stream={async function* () {}}
        getAccessToken={() => "token"}
        domainContext={{ schemas: [] }}
      />
    ),
  },

  UndoToast: {
    element: (
      <UndoToast
        what="Table 4"
        undoableUntil={new Date(Date.now() + 3_600_000).toISOString()}
        onUndo={async () => {}}
      />
    ),
  },

  ContextChip: {
    element: <ContextChip label="Reservation #123 · Fri 7pm" active onActiveChange={() => {}} />,
  },

  AgentLabel: {
    element: <AgentLabel did="Moved the party to table 4" dataUsed={["Floor plan"]} />,
  },

  AgentMark: {
    element: <AgentMark state="idle" />,
  },

  Chalkboard: {
    element: (
      <Chalkboard title="Board">
        <ChalkboardSection heading="Items">
          <ChalkboardItem name="Item 1" price="$10" />
        </ChalkboardSection>
      </Chalkboard>
    ),
  },

  Checkbox: {
    element: <Checkbox label="Accept terms" />,
  },

  Collapsible: {
    element: <Collapsible trigger="Details">Hidden content</Collapsible>,
  },

  Combobox: {
    element: (
      <Combobox
        label="Fruit"
        options={[
          { label: "Apple", value: "apple" },
          { label: "Banana", value: "banana" },
        ]}
      />
    ),
  },

  CommandPalette: {
    element: (
      <CommandPalette
        open={false}
        onOpenChange={noop}
        items={[{ id: "a", label: "Action A", onSelect: noop }]}
      />
    ),
  },

  ConfirmDialog: {
    element: (
      <ConfirmDialog
        open
        title="Are you sure?"
        description="This action cannot be undone."
        onConfirm={noop}
        onCancel={noop}
      />
    ),
  },

  ContextMenu: {
    element: (
      <ContextMenu items={[{ id: "copy", label: "Copy", onSelect: noop }]}>
        <div>Right-click this area</div>
      </ContextMenu>
    ),
  },

  DataList: {
    element: (
      <DataList
        items={[
          { label: "Name", value: "Rialto" },
          { label: "Version", value: "0.1.0" },
        ]}
      />
    ),
  },

  DataTable: {
    element: (
      <DataTable
        label="Drivers"
        columns={[
          { key: "name", header: "Driver", sortable: true, rowHeader: true },
          { key: "points", header: "Points", sortable: true, align: "right" },
        ]}
        data={[
          { name: "Hamilton", points: 347 },
          { name: "Verstappen", points: 395 },
        ]}
        rowKey={(r) => r.name}
        selectionMode="multiple"
        selectionLabel={(r) => `Select ${r.name}`}
      />
    ),
  },

  DepartureBoard: {
    element: <DepartureBoard phrases={["MAKE IT REAL", "SHIP THE FUTURE"]} />,
  },

  Dialog: {
    element: (
      <Dialog open onClose={noop} title="Test Dialog">
        <p>Dialog content</p>
      </Dialog>
    ),
  },

  DisabledTooltip: {
    element: (
      <DisabledTooltip disabled disabledReason="Feature not available">
        <button>Disabled action</button>
      </DisabledTooltip>
    ),
  },

  Divider: {
    element: <Divider />,
  },

  Drawer: {
    element: (
      <Drawer open onClose={noop} title="Menu">
        <p>Drawer content</p>
      </Drawer>
    ),
  },

  DropdownMenu: {
    element: (
      <DropdownMenu
        trigger={<button>Menu</button>}
        items={[
          { id: "profile", label: "Profile", onSelect: noop },
          { id: "settings", label: "Settings", onSelect: noop },
        ]}
      />
    ),
  },

  Ember: {
    element: <Ember />,
  },

  EmptyState: {
    element: (
      <EmptyState
        illustration="search"
        heading="No results"
        description="Try adjusting your filters."
      />
    ),
  },

  ErrorBoundary: {
    element: <ErrorBoundary>Child content</ErrorBoundary>,
  },

  FlipDot: {
    element: (
      <FlipDot
        aria-label="Status display"
        matrix={[
          [true, false, true],
          [false, true, false],
        ]}
      />
    ),
  },

  PromptStarters: {
    element: (
      <PromptStarters
        starters={[
          { label: "Tonight's covers", description: "Who is booked, by time" },
          { label: "Open tables" },
        ]}
        onSelect={() => {}}
      />
    ),
  },

  FollowUpChips: {
    element: (
      <FollowUpChips suggestions={["Move them to 8pm", "Email the party"]} onSelect={() => {}} />
    ),
  },

  ChoiceCard: {
    element: (
      <ChoiceCard
        prompt="Which service?"
        options={[
          { value: "lunch", label: "Lunch" },
          { value: "dinner", label: "Dinner" },
        ]}
        allowOther
        onAnswer={() => {}}
        onSkip={() => {}}
      />
    ),
  },

  ChatHistory: {
    element: (
      <ChatHistory
        conversations={[
          { id: "a", title: "Move the Chen party", updatedAt: 1_700_000_000_000 },
          { id: "b", title: "Pastry order", updatedAt: 1_700_000_100_000, pending: true },
        ]}
        activeId="a"
        now={1_700_000_200_000}
        onOpen={() => {}}
        onNew={() => {}}
        onDelete={() => {}}
      />
    ),
  },

  Footer: {
    element: <Footer copyright="© 2024 Rialto" />,
  },

  Form: {
    element: (
      <Form>
        <FormField name="email">
          <Input label="Email" />
        </FormField>
      </Form>
    ),
  },

  FormField: {
    element: (
      <Form>
        <FormField name="email">
          <Input label="Email" />
        </FormField>
      </Form>
    ),
  },

  GlobalNav: {
    element: (
      <GlobalNav
        currentApp="marketing"
        menu={{ label: "Engineering", items: [{ label: "Metrics", href: "/metrics" }] }}
      />
    ),
  },

  GuestCards: {
    element: (
      <GuestCards
        guests={[
          { name: "Maria Garcia", visits: 12, risk: "trusted", tags: ["VIP", "Regular"] },
          { name: "Tom Nguyen", visits: 1, risk: "standard" },
          { name: "Ana Ruiz", visits: 3, risk: "Watch list" },
        ]}
      />
    ),
  },

  Contour: {
    element: <Contour />,
  },

  Champagne: {
    element: <Champagne />,
  },

  DustMotes: {
    element: <DustMotes />,
  },

  Fireflies: {
    element: <Fireflies />,
  },

  Steam: {
    element: <Steam />,
  },

  Constellation: {
    element: <Constellation />,
  },

  Handshake: {
    element: <Handshake aria-label="Verifying sign-in" stations={["Browser", "Identity"]} />,
  },
  PaperTicket: {
    element: <PaperTicket stub="No. 42">Table for two</PaperTicket>,
  },
  PaperStamp: {
    element: <PaperStamp>Confirmed</PaperStamp>,
  },
  PaperEnvelope: {
    element: <PaperEnvelope front="For you">Join us</PaperEnvelope>,
  },
  StickerPeel: {
    element: <StickerPeel>Sticker</StickerPeel>,
  },
  PaperLoader: {
    element: <PaperLoader aria-label="Loading" />,
  },
  KitchenTimerLoader: {
    element: <KitchenTimerLoader aria-label="Loading" />,
  },
  HospitalityScene: {
    element: <HospitalityScene scene="door" aria-label="Welcoming you inside" />,
  },
  TiltCard: {
    element: (
      <TiltCard aria-label="Interactive card" front={<span>Front</span>} back={<span>Back</span>} />
    ),
  },
  PaymentCard: {
    element: (
      <PaymentCard
        cardNumber="4242 4242 4242 4242"
        cardholderName="Avery Chen"
        expiry="09/28"
        status="depositHeld"
      />
    ),
  },
  LoyaltyCard: {
    element: (
      <LoyaltyCard
        venueName="Osteria Rialto"
        memberName="Elena Rossi"
        tier="Gold"
        points={2450}
        visits={12}
        memberId="OR-88412"
      />
    ),
  },
  PaperReceipt: {
    element: <PaperReceipt>84 covers</PaperReceipt>,
  },
  PaperTear: {
    element: <PaperTear lower="Missing">404</PaperTear>,
  },
  PaperFold: {
    element: (
      <PaperFold start="Starters" end="Desserts" cover="Menu">
        Mains
      </PaperFold>
    ),
  },
  Heading: {
    element: <Heading>Title</Heading>,
  },

  Hero: {
    element: <Hero title="Hero Title" subtitle="Subtitle content" />,
  },

  HoverCard: {
    element: (
      <HoverCard content={<p>Card content</p>}>
        <button>Hover me</button>
      </HoverCard>
    ),
  },

  IconButton: {
    element: (
      <IconButton
        aria-label="Delete item"
        icon={
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M4 5h8v8H4z" />
          </svg>
        }
      />
    ),
  },

  FileUpload: {
    element: <FileUpload label="Menus" accept=".pdf" hint="PDF only" multiple />,
  },

  ImageUpload: {
    element: <ImageUpload label="Logo" />,
  },

  Input: {
    element: <Input label="Email" placeholder="you@example.com" />,
  },

  InputGroup: {
    element: (
      <InputGroup aria-label="Price">
        <span>$</span>
        <Input aria-label="Price" placeholder="0.00" />
      </InputGroup>
    ),
  },

  Kbd: {
    element: <Kbd>Cmd</Kbd>,
  },

  SourceChip: {
    element: (
      <p>
        Avery booked for four
        <SourceChip n={1} label="Reservation for Avery Chen" href="/reservations/42" />
      </p>
    ),
  },

  Letterboard: {
    element: (
      <Letterboard lines={["TODAY ONLY", [{ text: "OYSTERS " }, { text: "$1", accent: true }]]} />
    ),
  },

  Meter: {
    element: <Meter label="Storage" value={70} />,
  },

  Navbar: {
    element: (
      <Navbar
        logo="Rialto"
        links={[
          { id: "1", label: "Home", href: "/" },
          { id: "2", label: "Products", href: "/products" },
        ]}
      />
    ),
  },

  NavigationMenu: {
    element: (
      <NavigationMenu
        items={[
          { label: "Features", href: "/features" },
          { label: "Pricing", href: "/pricing" },
        ]}
      />
    ),
  },

  NeonSign: {
    // Every shape, lit and closed, so axe sees each variant's SVG parts and the banner lead.
    element: (
      <>
        <NeonSign state="open" aria-label="Open until 10:00 PM" />
        {(["swoosh", "boxed", "vertical", "arrow", "banner", "vintage"] as const).flatMap(
          (shape) => [
            <NeonSign
              key={`${shape}-open`}
              state="open"
              shape={shape}
              aria-label={`${shape} open`}
            />,
            <NeonSign
              key={`${shape}-closed`}
              state="closed"
              shape={shape}
              aria-label={`${shape} closed`}
            />,
          ]
        )}
        <NeonSign
          state="open"
          shape="boxed"
          tone={{ word: "purple", frame: "green" }}
          aria-label="Toned boxed open"
        />
      </>
    ),
  },

  NumberInput: {
    element: <NumberInput label="Quantity" value={1} onChange={noop} min={1} max={10} />,
  },

  PageHeader: {
    element: (
      <PageHeader
        title="Account Settings"
        breadcrumbs={[{ label: "Home", href: "/" }, { label: "Settings" }]}
      />
    ),
  },

  Pagination: {
    element: <Pagination page={1} totalPages={5} onChange={noop} />,
  },

  PinInput: {
    element: <PinInput label="Verification Code" length={4} />,
  },

  Popover: {
    element: (
      <Popover trigger={<button>Open</button>}>
        <p>Popover content</p>
      </Popover>
    ),
  },

  Progress: {
    element: <Progress value={45} aria-label="Loading" />,
  },

  ReservationList: {
    element: (
      <ReservationList
        reservations={[
          { time: "6:00 PM", guest: "Lee Family", partySize: 2, status: "CONFIRMED" },
          { time: "7:30 PM", partySize: 4, status: "PENDING" },
          { time: "8:15 PM", guest: "Ana Ruiz", partySize: 3, status: "Running late" },
        ]}
      />
    ),
  },

  ScrollArea: {
    element: (
      <ScrollArea maxHeight={200}>
        <p>Scrollable content</p>
      </ScrollArea>
    ),
  },

  SegmentedControl: {
    element: (
      <SegmentedControl
        segments={[
          { id: "a", label: "Alpha" },
          { id: "b", label: "Beta" },
        ]}
        value="a"
        onChange={noop}
      />
    ),
  },

  Select: {
    element: (
      <Select
        label="Theme"
        options={[
          { label: "Light", value: "light" },
          { label: "Dark", value: "dark" },
        ]}
      />
    ),
  },

  Sidebar: {
    element: (
      <Sidebar
        items={[
          { id: "1", label: "Dashboard", href: "/dashboard" },
          { id: "2", label: "Settings", href: "/settings" },
        ]}
      />
    ),
  },

  Skeleton: {
    element: (
      <SkeletonGroup>
        <Skeleton height={20} width="100%" />
      </SkeletonGroup>
    ),
  },

  SilkFlow: {
    element: <SilkFlow />,
  },

  Slider: {
    element: <Slider label="Volume" min={0} max={100} defaultValue={50} />,
  },

  /** Spinner is exported from Progress/Progress.tsx alongside Progress */
  Spinner: {
    element: <Spinner label="Loading" />,
  },

  SplitFlap: {
    element: <SplitFlap value="RIALTO" aria-label="Status: RIALTO" />,
  },

  SplitScreenExit: {
    element: (
      <SplitScreenExit active={false}>
        <button>Sign in</button>
      </SplitScreenExit>
    ),
  },

  Stack: {
    element: (
      <Stack direction="column" gap="md">
        <div>A</div>
        <div>B</div>
      </Stack>
    ),
  },

  Stat: {
    element: <Stat label="Revenue" value="$45,000" />,
  },

  StatusLED: {
    element: <StatusLED variant="success" label="Online" />,
  },

  Steps: {
    element: <Steps currentStep={1} steps={[{ label: "Step 1" }, { label: "Step 2" }]} />,
  },

  Wizard: {
    element: (
      <Wizard
        onSubmit={() => {}}
        steps={[
          { id: "a", title: "First", fields: ["a"], component: () => <p>First step</p> },
          { id: "b", title: "Second", fields: ["b"], component: () => <p>Second step</p> },
        ]}
      />
    ),
  },

  Table: {
    element: (
      <Table
        columns={[
          { header: "Name", key: "name" },
          { header: "Age", key: "age" },
        ]}
        data={[
          { name: "Alice", age: 30 },
          { name: "Bob", age: 25 },
        ]}
        rowKey={(r) => r.name}
      />
    ),
  },

  Tabs: {
    element: (
      <Tabs
        tabs={[
          { id: "a", label: "Tab A", content: <p>Content A</p> },
          { id: "b", label: "Tab B", content: <p>Content B</p> },
        ]}
      />
    ),
  },

  TagsInput: {
    element: <TagsInput label="Dietary notes" defaultValue={["vegan"]} />,
  },

  Tag: {
    element: <Tag>Beta</Tag>,
  },

  TapeChart: {
    element: <TapeChart rooms={[]} reservations={[]} startDate="2026-04-20" endDate="2026-04-27" />,
  },

  Text: {
    element: <Text>Some text content</Text>,
  },

  TextArea: {
    element: <TextArea label="Comments" placeholder="Write something..." />,
  },

  ThemeToggle: {
    element: <ThemeToggle theme="light" onToggle={noop} />,
  },

  TimePicker: {
    element: <TimePicker label="Time" value={null} onChange={noop} />,
  },

  Timeline: {
    element: (
      <Timeline
        events={[
          { title: "Created", timestamp: "2024-01-01" },
          { title: "Updated", timestamp: "2024-01-02" },
        ]}
      />
    ),
  },

  TimeSlots: {
    element: (
      <TimeSlots date="Friday, Oct 30" partySize={4} times={["6:00 PM", "7:45 PM", "8:30 PM"]} />
    ),
  },

  /** Toast is tested via ToastProvider — the provider renders accessible markup */
  Toast: {
    element: (
      <ToastProvider>
        <div>Content</div>
      </ToastProvider>
    ),
  },

  Toggle: {
    element: <Toggle label="Notifications" />,
  },

  Listbox: {
    element: (
      <Listbox
        aria-label="Sections"
        options={[
          { value: "bar", label: "Bar" },
          { value: "patio", label: "Patio" },
        ]}
      />
    ),
  },

  Toolbar: {
    element: (
      <Toolbar aria-label="Formatting">
        <button type="button">Bold</button>
        <button type="button">Italic</button>
      </Toolbar>
    ),
  },

  Tooltip: {
    element: (
      <Tooltip content="Save changes">
        <button>Save</button>
      </Tooltip>
    ),
  },

  Tree: {
    element: <Tree data={[{ id: "1", label: "Root", children: [{ id: "2", label: "Child" }] }]} />,
  },

  VisuallyHidden: {
    element: (
      <button type="button">
        <VisuallyHidden>Close</VisuallyHidden>
      </button>
    ),
  },

  WatchLoader: {
    element: <WatchLoader aria-label="Loading" />,
  },
} as const;

/**
 * Components that cannot be meaningfully axe-tested in jsdom.
 * Each entry requires a human-readable reason.
 *
 * A component here is explicitly excluded from the axe matrix, but still
 * documented — it does NOT silently fall through.
 */
export const SKIPPED_COMPONENTS: Record<string, { reason: string }> = {};
