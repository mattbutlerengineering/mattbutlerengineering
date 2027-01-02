import { StrictMode, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { Search, X } from "lucide-react";
import {
  Autocomplete,
  Button,
  Combobox,
  DatePicker,
  IconButton,
  Input,
  NumberInput,
  PinInput,
  SegmentedControl,
  Select,
  TagsInput,
  TextArea,
  TimePicker,
} from "../src/components/index.ts";
import "../src/styles-entry.css";

const OPTIONS = [
  { value: "all", label: "All actors" },
  { value: "staff", label: "Staff" },
];

const SIZES = ["sm", "md", "lg"] as const;

function Cell({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div data-control={name} style={{ minInlineSize: 0 }}>
      {children}
    </div>
  );
}

function Matrix({ size }: { size: (typeof SIZES)[number] }) {
  const [actor, setActor] = useState("all");
  const [text, setText] = useState("Ada");
  const [search, setSearch] = useState("query");
  const [n, setN] = useState<number | null>(2);
  const [seg, setSeg] = useState("a");
  const [tags, setTags] = useState<string[]>(["vip"]);
  const [combo, setCombo] = useState("staff");
  const [auto, setAuto] = useState("");
  const [date, setDate] = useState<string | null>("2027-01-02");
  const [time, setTime] = useState<string | null>("18:00");
  const [pin, setPin] = useState("");
  const numberSize = size === "sm" ? "small" : size === "lg" ? "large" : "default";

  return (
    <section data-size={size} style={{ marginBlockEnd: 32 }}>
      <h2>{size}</h2>
      <div
        data-row={size}
        style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "start" }}
      >
        <Cell name="input">
          <Input size={size} label="Text" value={text} onChange={(e) => setText(e.target.value)} />
        </Cell>
        <Cell name="search">
          <Input
            size={size}
            type="search"
            label="Search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </Cell>
        <Cell name="date">
          <Input size={size} type="date" label="Date" defaultValue="2027-01-02" />
        </Cell>
        <Cell name="select">
          <Select size={size} label="Select" value={actor} onChange={setActor} options={OPTIONS} />
        </Cell>
        <Cell name="native-select">
          <label>
            Native
            <select defaultValue="all" aria-label="Native select">
              <option value="all">All actors</option>
            </select>
          </label>
        </Cell>
        <Cell name="autocomplete">
          <Autocomplete label="Autocomplete" options={OPTIONS} value={auto} onChange={setAuto} />
        </Cell>
        <Cell name="combobox">
          <Combobox label="Combobox" options={OPTIONS} value={combo} onChange={setCombo} />
        </Cell>
        <Cell name="datepicker">
          <DatePicker size={size} label="DatePicker" value={date} onChange={setDate} />
        </Cell>
        <Cell name="timepicker">
          <TimePicker size={size} label="Time" value={time} onChange={setTime} />
        </Cell>
        <Cell name="number">
          <NumberInput size={numberSize} label="Number" value={n} onChange={setN} />
        </Cell>
        <Cell name="tags">
          <TagsInput label="Tags" value={tags} onChange={setTags} />
        </Cell>
        <Cell name="textarea">
          <TextArea label="Notes" rows={1} defaultValue="Hi" />
        </Cell>
        {size !== "lg" && (
          <Cell name="segmented">
            <SegmentedControl
              aria-label="View"
              size={size}
              value={seg}
              onChange={setSeg}
              segments={[
                { id: "a", label: "Day" },
                { id: "b", label: "Week" },
              ]}
            />
          </Cell>
        )}
        <Cell name="pin">
          <PinInput size={size} label="PIN" value={pin} onChange={setPin} length={4} />
        </Cell>
        <Cell name="button">
          <Button size={size}>Save</Button>
        </Cell>
        <Cell name="icon-button">
          <IconButton size={size} aria-label="Close" icon={<X size={16} />} />
        </Cell>
        <Cell name="icon-search">
          <IconButton size={size} aria-label="Find" icon={<Search size={16} />} />
        </Cell>
      </div>
    </section>
  );
}

function ActivityRow() {
  const [actor, setActor] = useState("all");
  const [from, setFrom] = useState("2027-01-02");
  return (
    <section>
      <h2>activity</h2>
      <div
        data-row="activity"
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 180px), 1fr))",
          gap: 8,
          alignItems: "start",
        }}
      >
        <Select
          label="Actor"
          value={actor}
          onChange={setActor}
          options={[
            { value: "all", label: "All actors" },
            { value: "staff", label: "Staff" },
          ]}
        />
        <Input type="date" label="From" value={from} onChange={(e) => setFrom(e.target.value)} />
        <Input type="date" label="To" value={from} onChange={(e) => setFrom(e.target.value)} />
        <Input type="search" label="Search" placeholder="Search activity" />
      </div>
    </section>
  );
}

function App() {
  return (
    <div
      style={{
        padding: 24,
        background: "var(--rialto-surface)",
        color: "var(--rialto-text-primary)",
        minBlockSize: "100vh",
      }}
    >
      <ActivityRow />
      {SIZES.map((size) => (
        <Matrix key={size} size={size} />
      ))}
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
