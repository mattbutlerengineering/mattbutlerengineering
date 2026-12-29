import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { JsonInspector } from "./JsonInspector.js";

const mockDownloadJson = vi.fn();
vi.mock("../utils/downloadJson.js", () => ({
  downloadJson: (...args: unknown[]) => mockDownloadJson(...args),
}));

const mockCopy = vi.fn().mockResolvedValue(undefined);
vi.mock("../hooks/useCopyToClipboard.js", () => ({
  useCopyToClipboard: () => ({ copied: false, copy: mockCopy }),
}));

vi.mock("./JsonInspector.module.css", () => ({
  default: {
    inspector: "inspector",
    toolbar: "toolbar",
    label: "label",
    searchGroup: "searchGroup",
    searchInput: "searchInput",
    matchCount: "matchCount",
    scrollArea: "scrollArea",
    empty: "empty",
    block: "block",
    collapseToggle: "collapseToggle",
    arrow: "arrow",
    collapsedRow: "collapsedRow",
    lineNumber: "lineNumber",
    pre: "pre",
    collapsedCode: "collapsedCode",
    ellipsis: "ellipsis",
    expandedBlock: "expandedBlock",
    lineRow: "lineRow",
    jsonKey: "jsonKey",
    jsonString: "jsonString",
    jsonBoolean: "jsonBoolean",
    jsonNull: "jsonNull",
    jsonNumber: "jsonNumber",
    searchMatch: "searchMatch",
  },
}));

describe("JsonInspector", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("should show 'No data yet' when rawLines is empty", () => {
    render(<JsonInspector rawLines={[]} isStreaming={false} />);
    expect(screen.getByText("No data yet")).toBeDefined();
  });

  it("keeps a key and its value on one line instead of a block per token", () => {
    render(<JsonInspector rawLines={['{"name":"test"}']} isStreaming={false} />);
    const key = screen.getByText('"name":');
    const value = screen.getByText('"test"');
    expect(key.tagName).toBe("SPAN");
    expect(value.tagName).toBe("SPAN");
    expect(key.closest("[class*=lineRow]")).toBe(value.closest("[class*=lineRow]"));
  });

  it("marks a match that spans syntax tokens (#14672)", () => {
    const { container } = render(
      <JsonInspector rawLines={['{"variant":"primary"}']} isStreaming={false} />
    );
    fireEvent.change(screen.getByRole("textbox", { name: "Search JSON" }), {
      target: { value: '"variant": "pri' },
    });
    const marked = Array.from(container.querySelectorAll("mark"), (m) => m.textContent).join("");
    expect(screen.getByText("1 match")).toBeDefined();
    expect(marked).toBe('"variant": "pri');
  });

  it("marks the right text after a letter that grows when lowercased (#14672)", () => {
    const { container } = render(
      <JsonInspector rawLines={['{"İl":"ankara"}']} isStreaming={false} />
    );
    fireEvent.change(screen.getByRole("textbox", { name: "Search JSON" }), {
      target: { value: "ANKARA" },
    });
    expect(container.querySelector("mark")?.textContent).toBe("ankara");
  });

  // Browser audit #7463: two unlabeled <aside>s tripped axe landmark-unique.
  it("names its complementary landmark so it is distinct from the history panel", () => {
    render(<JsonInspector rawLines={[]} isStreaming={false} />);
    expect(screen.getByRole("complementary", { name: "JSON inspector" })).toBeDefined();
  });

  it("shows a distinct loading state while streaming with no lines yet (#7463)", () => {
    render(<JsonInspector rawLines={[]} isStreaming={true} />);
    expect(screen.getByText("Generating…")).toBeDefined();
    expect(screen.queryByText("No data yet")).toBeNull();
  });

  it("shows a deliberate error state when generation failed with no lines (#7463)", () => {
    render(
      <JsonInspector rawLines={[]} isStreaming={false} error={new Error("Generation failed")} />
    );
    expect(screen.getByText("Couldn't generate JSON")).toBeDefined();
    expect(screen.queryByText("No data yet")).toBeNull();
  });

  it("should render JSON lines", () => {
    const rawLines = ['{"name": "test", "value": 123}'];
    render(<JsonInspector rawLines={rawLines} isStreaming={false} />);
    expect(screen.getByText("JSON")).toBeDefined();
  });

  it("should show search input", () => {
    const rawLines = ['{"key": "value"}'];
    render(<JsonInspector rawLines={rawLines} isStreaming={false} />);
    expect(screen.getByPlaceholderText("Search...")).toBeDefined();
  });

  it("should highlight matching search text", () => {
    const rawLines = ['{"name": "test"}'];
    render(<JsonInspector rawLines={rawLines} isStreaming={false} />);
    const searchInput = screen.getByPlaceholderText("Search...");
    fireEvent.change(searchInput, { target: { value: "test" } });
    vi.advanceTimersByTime(300);
    expect(screen.getByText("test")).toBeDefined();
  });

  it("should have copy button", () => {
    const rawLines = ['{"key": "value"}'];
    render(<JsonInspector rawLines={rawLines} isStreaming={false} />);
    expect(screen.getByText("Copy")).toBeDefined();
  });

  it("downloads the parsed lines as one JSON array for a multi-line spec", () => {
    const rawLines = ['{"op":"add","path":"/a"}', '{"op":"add","path":"/b"}'];
    render(<JsonInspector rawLines={rawLines} isStreaming={false} />);
    fireEvent.click(screen.getByText("Download"));
    expect(mockDownloadJson).toHaveBeenCalledWith([
      { op: "add", path: "/a" },
      { op: "add", path: "/b" },
    ]);
  });

  it("copies the same single valid JSON document that Download exports", () => {
    const rawLines = ['{"op":"add","path":"/a"}', '{"op":"add","path":"/b"}'];
    render(<JsonInspector rawLines={rawLines} isStreaming={false} />);
    fireEvent.click(screen.getByText("Copy"));
    const copied = mockCopy.mock.calls[0]?.[0] as string;
    expect(JSON.parse(copied)).toEqual([
      { op: "add", path: "/a" },
      { op: "add", path: "/b" },
    ]);
  });

  it("keeps a non-JSON line as a string instead of throwing", () => {
    render(<JsonInspector rawLines={['{"a":1}', "not json"]} isStreaming={false} />);
    fireEvent.click(screen.getByText("Download"));
    expect(mockDownloadJson).toHaveBeenCalledWith([{ a: 1 }, "not json"]);
  });

  it("should have download button", () => {
    const rawLines = ['{"key": "value"}'];
    render(<JsonInspector rawLines={rawLines} isStreaming={false} />);
    expect(screen.getByText("Download")).toBeDefined();
  });

  it("should have JSON label", () => {
    const rawLines = ['{"key": "value"}'];
    render(<JsonInspector rawLines={rawLines} isStreaming={false} />);
    expect(screen.getByText("JSON")).toBeDefined();
  });

  it("should not re-highlight an unrelated block's lines when a different block's collapse is toggled", () => {
    const rawLines = ['{"markerZQX9": "unrelatedValue123"}', '{"toggleTarget": true}'];
    // Pretty-printed via JSON.stringify(..., null, 2): the second line of block 0.
    const unrelatedLine = '  "markerZQX9": "unrelatedValue123"';
    const execSpy = vi.spyOn(RegExp.prototype, "exec");

    render(<JsonInspector rawLines={rawLines} isStreaming={false} />);

    const countExecCallsForUnrelatedLine = () =>
      execSpy.mock.calls.filter((args) => args[0] === unrelatedLine).length;

    const baseline = countExecCallsForUnrelatedLine();
    expect(baseline).toBeGreaterThan(0);

    // Toggle the SECOND block's collapse state — the first (unrelated) block's
    // props/content are unchanged, so its lines should not be re-highlighted.
    const toggleButtons = screen.getAllByLabelText("Collapse block");
    const secondBlockToggle = toggleButtons[1];
    if (!secondBlockToggle) throw new Error("expected two collapse toggle buttons");
    fireEvent.click(secondBlockToggle);

    expect(countExecCallsForUnrelatedLine()).toBe(baseline);

    execSpy.mockRestore();
  });

  it("preserves collapsed state while streaming the same spec and resets on a new or cleared spec", () => {
    const line0 = '{"op":"add","path":"/a"}';
    const line1 = '{"op":"add","path":"/b"}';
    const line2 = '{"op":"add","path":"/c"}';
    const otherLine0 = '{"op":"add","path":"/different"}';

    const { rerender } = render(<JsonInspector rawLines={[line0, line1]} isStreaming={true} />);

    fireEvent.click(screen.getAllByLabelText("Collapse block")[0]!);
    expect(screen.getAllByRole("button")[2]?.getAttribute("aria-expanded")).toBe("false");

    // Appending a line to the same spec keeps block 0 collapsed.
    rerender(<JsonInspector rawLines={[line0, line1, line2]} isStreaming={true} />);
    expect(screen.getAllByRole("button")[2]?.getAttribute("aria-expanded")).toBe("false");

    // Switching to a different spec resets block 0 to expanded.
    rerender(<JsonInspector rawLines={[otherLine0]} isStreaming={false} />);
    expect(screen.getByLabelText("Collapse block").getAttribute("aria-expanded")).toBe("true");

    // Clearing and starting fresh also resets collapsed state.
    fireEvent.click(screen.getByLabelText("Collapse block"));
    expect(screen.getByLabelText("Expand block").getAttribute("aria-expanded")).toBe("false");
    rerender(<JsonInspector rawLines={[]} isStreaming={false} />);
    rerender(<JsonInspector rawLines={[otherLine0]} isStreaming={false} />);
    expect(screen.getByLabelText("Collapse block").getAttribute("aria-expanded")).toBe("true");
  });

  it("re-enables auto-scroll when a new spec loads after manual scroll-up", () => {
    const line0 = '{"op":"add","path":"/a"}';
    const line1 = '{"op":"add","path":"/b"}';
    const otherLine0 = '{"op":"add","path":"/new"}';

    const { rerender } = render(<JsonInspector rawLines={[line0]} isStreaming={true} />);
    const scrollArea = screen.getByRole("complementary", { name: "JSON inspector" })
      .lastChild as HTMLDivElement;

    Object.defineProperty(scrollArea, "scrollHeight", { value: 500, configurable: true });
    Object.defineProperty(scrollArea, "clientHeight", { value: 100, configurable: true });
    scrollArea.scrollTop = 100;
    fireEvent.scroll(scrollArea);

    // Appending to the same spec respects manual scroll-up.
    rerender(<JsonInspector rawLines={[line0, line1]} isStreaming={true} />);
    expect(scrollArea.scrollTop).toBe(100);

    // Switching to a new spec re-enables auto-scroll to the bottom.
    rerender(<JsonInspector rawLines={[otherLine0]} isStreaming={true} />);
    expect(scrollArea.scrollTop).toBe(500);
  });

  it("announces live search match counts and hides decorative collapse arrows from assistive tech", () => {
    render(<JsonInspector rawLines={['{"name":"test"}']} isStreaming={false} />);
    fireEvent.change(screen.getByPlaceholderText("Search..."), { target: { value: "test" } });

    const matchCount = screen.getByText("1 match");
    expect(matchCount.getAttribute("aria-live")).toBe("polite");
    expect(matchCount.getAttribute("aria-atomic")).toBe("true");

    const toggle = screen.getByLabelText("Collapse block");
    expect(toggle.querySelector(".arrow")?.getAttribute("aria-hidden")).toBe("true");
  });
});
