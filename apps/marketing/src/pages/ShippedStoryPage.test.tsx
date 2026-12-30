import { Component, useEffect, type ReactNode } from "react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useNavigate } from "react-router";
import type { ShippedFeature } from "../data/shipped-features.js";

vi.mock("@mattbutlerengineering/rialto", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  Heading: ({ level, children }: { level: number; children: ReactNode }) => {
    const Tag = `h${level}` as "h1";
    return <Tag>{children}</Tag>;
  },
  Text: ({ children }: { children: ReactNode }) => <p>{children}</p>,
  Card: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  Badge: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}));

const mockData = vi.hoisted(() => ({
  feature: undefined as unknown,
  bySlug: {} as Record<string, unknown>,
}));
const lookup = (slug: string) => mockData.bySlug[slug] ?? mockData.feature;
vi.mock("../data/shipped-features.js", () => ({
  findShippedSummary: (slug: string) => lookup(slug),
}));
const loadStory = vi.hoisted(() => vi.fn<(slug: string) => Promise<unknown>>());
vi.mock("../data/shipped-story.js", () => ({ loadShippedStory: loadStory }));
beforeEach(() => {
  loadStory.mockReset().mockImplementation(async (slug) => lookup(slug));
});
const videoData = vi.hoisted(() => ({ video: undefined as unknown }));
vi.mock("../data/shipped-videos.js", () => ({
  findShippedVideo: () => videoData.video,
}));
vi.mock("../components/ShippedVideo.js", () => ({
  ShippedVideo: () => <div data-testid="promo-video" />,
}));
vi.mock("./NotFoundPage.js", () => ({ NotFoundPage: () => <h1>404</h1> }));

import { useRouteMeta } from "../utils/route-meta.js";
import { ShippedStoryPage } from "./ShippedStoryPage.js";

function feature(over: Partial<ShippedFeature> = {}): ShippedFeature {
  return {
    slug: "demo",
    title: "Demo feature",
    trackingIssue: 10,
    proposalIssue: 5,
    proposalEvidence: "Guests keep asking for this.",
    proposedAt: "2026-10-01T00:00:00Z",
    firstMergedAt: "2026-10-02T00:00:00Z",
    lastMergedAt: "2026-10-03T00:00:00Z",
    wallClockHours: 48,
    liveUrl: "/hospitality/",
    children: [
      {
        issue: 11,
        title: "first child",
        prs: [
          {
            number: 21,
            title: "pr one",
            mergedAt: "2026-10-02T00:00:00Z",
            mergeCommit: "abc",
            reviewVerdict: "pass",
            ciGate: "success",
          },
        ],
      },
      {
        issue: 12,
        title: "second child",
        prs: [
          {
            number: 22,
            title: "pr two",
            mergedAt: "2026-10-03T00:00:00Z",
            mergeCommit: "def",
            reviewVerdict: null,
            ciGate: null,
          },
        ],
      },
    ],
    ...over,
  };
}

const renderPage = () =>
  renderSettled(
    <MemoryRouter initialEntries={["/shipped/demo"]}>
      <Routes>
        <Route path="/shipped/:slug" element={<ShippedStoryPage />} />
      </Routes>
    </MemoryRouter>
  );

async function renderSettled(ui: ReactNode) {
  let result: ReturnType<typeof render> | undefined;
  await act(async () => {
    result = render(ui);
  });
  if (result === undefined) throw new Error("render did not run");
  return result;
}

function MetaHost({ children }: { readonly children: ReactNode }) {
  useRouteMeta();
  return <>{children}</>;
}

describe("ShippedStoryPage head metadata", () => {
  beforeEach(() => {
    mockData.bySlug = {};
    mockData.feature = feature();
    videoData.video = undefined;
    document.head.innerHTML = "";
    document.title = "Matt Butler Engineering";
  });

  it("titles the document with the story's feature title, surviving useRouteMeta", async () => {
    await renderSettled(
      <MemoryRouter initialEntries={["/shipped/demo"]}>
        <MetaHost>
          <Routes>
            <Route path="/shipped/:slug" element={<ShippedStoryPage />} />
          </Routes>
        </MetaHost>
      </MemoryRouter>
    );
    const expected = "Demo feature — Shipped — Matt Butler Engineering";
    expect(document.title).toBe(expected);
    const content = (selector: string) =>
      document.head.querySelector(selector)?.getAttribute("content");
    expect(content('meta[property="og:title"]')).toBe(expected);
    expect(content('meta[name="twitter:title"]')).toBe(expected);
    expect(content('meta[name="description"]')).toContain("Demo feature");
  });

  it("keeps proposal markdown out of the document description", async () => {
    mockData.feature = feature({
      proposalEvidence: "- **bold** `code` #6716",
    });
    await renderSettled(
      <MemoryRouter initialEntries={["/shipped/demo"]}>
        <MetaHost>
          <Routes>
            <Route path="/shipped/:slug" element={<ShippedStoryPage />} />
          </Routes>
        </MetaHost>
      </MemoryRouter>
    );
    const description =
      document.head.querySelector('meta[name="description"]')?.getAttribute("content") ?? "";
    expect(description).toContain("Demo feature");
    expect(description).not.toContain("**");
    expect(description).not.toContain("`");
    expect(description).not.toContain("#6716");
    expect(description).not.toContain("bold");
  });

  it("follows client-side navigation story A -> story B -> /shipped index", async () => {
    mockData.bySlug = {
      a: feature({ slug: "a", title: "Story A" }),
      b: feature({ slug: "b", title: "Story B" }),
    };
    const nav = { go: (_to: string): void => undefined };
    function Nav() {
      const navigate = useNavigate();
      useEffect(() => {
        nav.go = (to) => void navigate(to);
      }, [navigate]);
      return null;
    }
    await renderSettled(
      <MemoryRouter initialEntries={["/shipped/a"]}>
        <Nav />
        <MetaHost>
          <Routes>
            <Route path="/shipped" element={<h1>index</h1>} />
            <Route path="/shipped/:slug" element={<ShippedStoryPage />} />
          </Routes>
        </MetaHost>
      </MemoryRouter>
    );
    expect(document.title).toBe("Story A — Shipped — Matt Butler Engineering");
    await act(async () => nav.go("/shipped/b"));
    expect(document.title).toBe("Story B — Shipped — Matt Butler Engineering");
    await act(async () => nav.go("/shipped"));
    expect(document.title).toBe("Shipped by the Factory — Matt Butler Engineering");
  });

  it("gives an unknown slug the not-found title and noindex", async () => {
    mockData.feature = undefined;
    document.head.innerHTML =
      '<meta name="robots" content="index, follow" /><link rel="canonical" href="https://mattbutlerengineering.com/" />';
    await renderSettled(
      <MemoryRouter initialEntries={["/shipped/nope-123"]}>
        <MetaHost>
          <Routes>
            <Route path="/shipped/:slug" element={<ShippedStoryPage />} />
          </Routes>
        </MetaHost>
      </MemoryRouter>
    );
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("404");
    expect(document.title).toBe("Page not found — Matt Butler Engineering");
    expect(document.head.querySelector('meta[name="robots"]')?.getAttribute("content")).toBe(
      "noindex"
    );
    expect(document.head.querySelector('link[rel="canonical"]')).toBeNull();
  });

  it("restores an indexable story head after an unknown slug", async () => {
    mockData.feature = undefined;
    mockData.bySlug = { a: feature({ slug: "a", title: "Story A" }) };
    document.head.innerHTML = '<meta name="robots" content="index, follow" />';
    const nav = { go: (_to: string): void => undefined };
    function Nav() {
      const navigate = useNavigate();
      useEffect(() => {
        nav.go = (to) => void navigate(to);
      }, [navigate]);
      return null;
    }
    await renderSettled(
      <MemoryRouter initialEntries={["/shipped/a"]}>
        <Nav />
        <MetaHost>
          <Routes>
            <Route path="/shipped/:slug" element={<ShippedStoryPage />} />
          </Routes>
        </MetaHost>
      </MemoryRouter>
    );
    expect(document.title).toBe("Story A — Shipped — Matt Butler Engineering");
    await act(async () => nav.go("/shipped/nope-123"));
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("404");
    expect(document.title).toBe("Page not found — Matt Butler Engineering");
    expect(document.head.querySelector('meta[name="robots"]')?.getAttribute("content")).toBe(
      "noindex"
    );
    await act(async () => nav.go("/shipped/a"));
    expect(document.title).toBe("Story A — Shipped — Matt Butler Engineering");
    expect(document.head.querySelector('meta[name="robots"]')?.getAttribute("content")).toBe(
      "index, follow"
    );
    expect(document.head.querySelector('link[rel="canonical"]')?.getAttribute("href")).toBe(
      "https://mattbutlerengineering.com/shipped/a"
    );
  });
});

describe("ShippedStoryPage", () => {
  beforeEach(() => {
    mockData.feature = feature();
    videoData.video = undefined;
  });

  it("renders the NotFound page for an unknown slug", async () => {
    mockData.feature = undefined;
    await renderPage();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("404");
  });

  it("renders decoded ampersands in decomposition link names", async () => {
    mockData.feature = feature({
      children: [
        {
          issue: 9516,
          title:
            "[Feature] Rialto catalog widening [1/8]: form & composite input catalogs (TextArea, Autocomplete, DateRangePicker, InputGroup, Collapsible)",
          prs: [
            {
              number: 9529,
              title:
                "feat(gen): catalog form & composite components for AI generation (mbe-feature-drain #9516)",
              mergedAt: "2026-11-24T18:04:15.000Z",
              mergeCommit: "d95e7e48c4df5e7642c05c36946c70fdc64e5c8d",
              reviewVerdict: null,
              ciGate: "success",
            },
          ],
        },
      ],
    });
    await renderPage();
    const link = screen.getByRole("link", {
      name: /#9516 .*form & composite input catalogs/,
    });
    expect(link).toHaveAccessibleName(
      "#9516 [Feature] Rialto catalog widening [1/8]: form & composite input catalogs (TextArea, Autocomplete, DateRangePicker, InputGroup, Collapsible)"
    );
    expect(link.textContent).not.toContain("&amp;");
  });

  it("renders decoded markup in titles as text, not HTML", async () => {
    mockData.feature = feature({
      children: [
        {
          issue: 11,
          title: '<img src="x" onerror="alert(1)"> & more',
          prs: [
            {
              number: 21,
              title: "pr one",
              mergedAt: "2026-10-02T00:00:00Z",
              mergeCommit: "abc",
              reviewVerdict: "pass",
              ciGate: "success",
            },
          ],
        },
      ],
    });
    const { container } = await renderPage();
    expect(container.querySelector("img")).toBeNull();
    expect(screen.getByRole("link", { name: /#11 <img src="x"/ })).toHaveTextContent(
      '#11 <img src="x" onerror="alert(1)"> & more'
    );
  });

  it("renders title, proposal, children in order and PR badges", async () => {
    await renderPage();
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Demo feature");
    expect(screen.getByText(/proposed → shipped in 2 days/i)).toBeInTheDocument();
    expect(screen.getByText("Guests keep asking for this.")).toBeInTheDocument();
    const h2s = screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
    expect(h2s).toEqual(["Proposal", "Decomposition", "Pull requests", "See it live"]);
    const items = screen.getAllByRole("listitem").map((li) => li.textContent ?? "");
    expect(items[0]).toContain("first child");
    expect(items[1]).toContain("second child");
    expect(screen.getByText("Review: pass")).toBeInTheDocument();
    expect(screen.getByText("CI Gate: success")).toBeInTheDocument();
    expect(screen.getByText("Review: not recorded")).toBeInTheDocument();
    expect(screen.getByText("CI Gate: not recorded")).toBeInTheDocument();
  });

  it("links to GitHub safely and back to the index", async () => {
    await renderPage();
    const pr = screen.getByRole("link", { name: /#21/ });
    expect(pr).toHaveAttribute(
      "href",
      "https://github.com/mattbutlerengineering/mattbutlerengineering/pull/21"
    );
    expect(pr).toHaveAttribute("target", "_blank");
    expect(pr).toHaveAttribute("rel", "noopener noreferrer");
    expect(screen.getByRole("link", { name: /back to all shipped features/i })).toHaveAttribute(
      "href",
      "/shipped"
    );
    expect(screen.getByRole("link", { name: /see it live/i })).toHaveAttribute(
      "href",
      "/hospitality/"
    );
  });

  it("renders proposal bullets, bold, and inline code", async () => {
    mockData.feature = feature({
      proposalEvidence: [
        "- adoption is still just **6 endpoint-definition files** (`autopilot.ts`)",
        "- hardened by #6716",
      ].join("\n"),
    });
    await renderPage();
    const proposal = proposalSection();
    const items = within(proposal).getAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(items[0]?.querySelector("strong")).toHaveTextContent("6 endpoint-definition files");
    expect(items[0]?.querySelector("code")).toHaveTextContent("autopilot.ts");
    expect(items[0]?.textContent).not.toContain("**");
    expect(items[0]?.textContent).not.toContain("`");
    const issue = within(proposal).getByRole("link", { name: "#6716" });
    expect(issue).toHaveAttribute(
      "href",
      "https://github.com/mattbutlerengineering/mattbutlerengineering/issues/6716"
    );
    expect(issue).toHaveAttribute("target", "_blank");
    expect(issue).toHaveAttribute("rel", "noopener noreferrer");
  });

  it("formats bold and code inside a proposal paragraph that is not a list", async () => {
    mockData.feature = feature({
      proposalEvidence: "Pilot scope is **services/users** via `stryker.config.mjs`.",
    });
    await renderPage();
    const proposal = proposalSection();
    expect(proposal.querySelector("ul")).toBeNull();
    expect(proposal.querySelector("strong")).toHaveTextContent("services/users");
    expect(proposal.querySelector("code")).toHaveTextContent("stryker.config.mjs");
    expect(proposal.textContent).not.toContain("**");
    expect(proposal.textContent).not.toContain("`");
  });

  it("does not inject HTML from proposal evidence", async () => {
    mockData.feature = feature({
      proposalEvidence: [
        '- <img src="x" onerror="alert(1)">',
        "- **bold** and `code`",
        "- <script>alert(1)</script> [bad](javascript:alert(1))",
      ].join("\n"),
    });
    const { container } = await renderPage();
    expect(container.querySelector("img, script, iframe, object, embed")).toBeNull();
    expect(container.querySelector("[onerror], [onload], [onclick]")).toBeNull();
    const proposal = proposalSection();
    expect(proposal.textContent).toContain('<img src="x" onerror="alert(1)">');
    expect(proposal.textContent).toContain("<script>alert(1)</script>");
    expect(proposal.querySelector("strong")).toHaveTextContent("bold");
    expect(proposal.querySelector("code")).toHaveTextContent("code");
    expect(within(proposal).queryByRole("link", { name: "bad" })).toBeNull();
    expect(proposal.textContent).toContain("javascript:alert(1)");
  });

  it("omits proposal and live sections when null", async () => {
    mockData.feature = feature({
      proposalIssue: null,
      proposalEvidence: null,
      proposedAt: null,
      liveUrl: null,
    });
    await renderPage();
    const h2s = screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
    expect(h2s).toEqual(["Decomposition", "Pull requests"]);
    expect(screen.queryByRole("link", { name: /see it live/i })).toBeNull();
  });

  it("hides an empty proposal excerpt", async () => {
    mockData.feature = feature({
      proposalIssue: 11984,
      proposalEvidence: "   ",
    });
    await renderPage();
    expect(screen.queryByRole("heading", { name: "Proposal" })).toBeNull();
    expect(screen.queryByText(/Generated by/)).toBeNull();
  });

  it("shows a Watch the demo section right after the subtitle when a video exists", async () => {
    videoData.video = { slug: "demo" };
    await renderPage();
    expect(screen.getByTestId("promo-video")).toBeInTheDocument();
    const h2s = screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
    expect(h2s[0]).toBe("Watch the demo");
  });

  it("omits the video section when there is no video", async () => {
    await renderPage();
    expect(screen.queryByTestId("promo-video")).toBeNull();
    expect(screen.queryByRole("heading", { name: "Watch the demo" })).toBeNull();
  });

  it("shows the title and a loading status until the story detail arrives", async () => {
    let arrive: (story: unknown) => void = () => undefined;
    loadStory.mockImplementation(() => new Promise((resolve) => (arrive = resolve)));
    await renderPage();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Demo feature");
    expect(screen.getByRole("status")).toHaveTextContent("Loading story");
    expect(screen.queryByRole("heading", { name: "Decomposition" })).toBeNull();
    await act(async () => arrive(feature()));
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.getByRole("heading", { name: "Decomposition" })).toBeInTheDocument();
  });

  it("hands a failed detail load to the error boundary", async () => {
    loadStory.mockRejectedValue(new Error("chunk gone"));
    const silenced = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await renderSettled(
      <Boundary>
        <MemoryRouter initialEntries={["/shipped/demo"]}>
          <Routes>
            <Route path="/shipped/:slug" element={<ShippedStoryPage />} />
          </Routes>
        </MemoryRouter>
      </Boundary>
    );
    expect(screen.getByRole("alert")).toHaveTextContent("chunk gone");
    silenced.mockRestore();
  });

  it("steps section headings down below 375px so an unbreakable word fits", () => {
    // Heading size 2 is text-3xl (~48px). "Decomposition" is one word and
    // paints ~313px wide, past the 256px content box a 320px viewport leaves
    // once the presenting vibe's 32px padding is subtracted. The step-down
    // has to live under the 375px visual-regression viewport, where text-3xl
    // already stays on screen.
    const css = readFileSync(join(__dirname, "ShippedStoryPage.module.css"), "utf8");
    const narrow = narrowSectionHeadingRule(css);
    expect(narrow, "expected a max-width query under 375px covering .section h2").not.toBe("");
    expect(narrow).toMatch(/font-size:\s*var\(--rialto-text-2xl\)/);
    expect(narrow).toMatch(/overflow-wrap:\s*anywhere/);
    // Wider viewports, including the 375px visual baseline, keep size 2.
    const aboveTheFold = css.replace(
      /@media\s*\([^)]*max-width:\s*(?:3[0-6]\d|37[0-4])px[^)]*\)\s*\{[\s\S]*?\n\}/g,
      ""
    );
    expect(aboveTheFold).not.toMatch(/\.section h2[\s\S]*font-size:\s*var\(--rialto-text-2xl\)/);
  });
});

class Boundary extends Component<{ children: ReactNode }, { message: string | null }> {
  override state = { message: null as string | null };
  static getDerivedStateFromError(error: Error) {
    return { message: error.message };
  }
  override render() {
    const { message } = this.state;
    return message === null ? this.props.children : <p role="alert">{message}</p>;
  }
}

function proposalSection(): HTMLElement {
  const section = screen.getByRole("heading", { name: "Proposal" }).closest("section");
  if (section === null) throw new Error("Proposal section missing");
  return section;
}

/** Body of a max-width query at 320–374px that restyles `.section h2`. */
function narrowSectionHeadingRule(css: string): string {
  const blocks = css.matchAll(/@media\s*\(([^)]*)\)\s*\{([\s\S]*?)\n\}/g);
  for (const [, condition, body] of blocks) {
    const max = condition?.match(/max-width:\s*(\d+)px/);
    if (max === null || max === undefined) continue;
    const width = Number(max[1]);
    if (width < 320 || width > 374) continue;
    if (body?.includes(".section h2")) return body;
  }
  return "";
}
