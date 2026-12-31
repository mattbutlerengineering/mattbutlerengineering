import { describe, expect, it } from "vitest";
import { pageSourceRules, pageStyleRules } from "./page-rules.js";

const copy = { "terms.back": "Back to settings", "terms.add": "Add term" };
const rules = (file: string, source: string) =>
  pageSourceRules(file, source, copy).map((o) => o.rule);

describe("pageSourceRules", () => {
  it("requires PageBody beside PageHeader on a dashboard page", () => {
    expect(rules("pages/XPage.tsx", `<PageHeader title="x" />`)).toEqual(["missing-page-body"]);
    expect(rules("pages/XPage.tsx", `<PageHeader title="x" /><PageBody>y</PageBody>`)).toEqual([]);
    expect(rules("pages/InvitePage.tsx", `<PageHeader title="x" />`)).toEqual([]);
  });

  it("rejects a subheading as large as the page title", () => {
    const body = (heading: string) => `<PageBody>${heading}</PageBody>`;
    for (const bad of [
      `<Heading level={2}>a</Heading>`,
      `<Heading level={2} size={4}>a</Heading>`,
      `<Heading id={id} level={3}>a</Heading>`,
      `<Text as="h2" variant="display">a</Text>`,
    ]) {
      expect(rules("components/x/Y.tsx", body(bad)), bad).toEqual(["oversized-subheading"]);
    }
    for (const good of [
      `<Heading level={2} size={5}>a</Heading>`,
      `<Heading level={5}>a</Heading>`,
      `<Text as="h2" variant="label">a</Text>`,
    ]) {
      expect(rules("components/x/Y.tsx", body(good)), good).toEqual([]);
    }
  });

  it("ignores commented-out markup and reads a braced `as`", () => {
    expect(rules("components/x/Y.tsx", `{/* <Heading level={2}>a</Heading> */}`)).toEqual([]);
    expect(rules("components/x/Y.tsx", `<Text as={"h2"} variant="display">a</Text>`)).toEqual([
      "oversized-subheading",
    ]);
  });

  it("does not take a comment opener inside a string for a comment", () => {
    const source = `<input accept="image/*" /><Heading level={2}>a</Heading>{/* note */}`;
    expect(rules("components/x/Y.tsx", source)).toEqual(["oversized-subheading"]);
  });

  it.each([
    ["let", `let back = null; if (x) back = <Link to="/s">{t("terms.back")}</Link>;`, "back"],
    ["function", `function back() { return <Link to="/s">{t("terms.back")}</Link>; }`, "back()"],
    [
      "arrow function",
      `const back = () => { const to = "/s"; return <Link to={to}>{t("terms.back")}</Link>; };`,
      "back()",
    ],
    ["typed const", `const back: ReactNode = <Link to="/s">{t("terms.back")}</Link>;`, "back"],
    ["generic function", `function back<T>(x: T) { return <a>{t("terms.back")}</a>; }`, "back(1)"],
    ["component", `function Back() { return <a href="/s">{t("terms.back")}</a>; }`, "<Back />"],
  ])("follows a back link built with a %s", (_kind, declaration, use) => {
    const header = (aside: string) => `${declaration} <PageHeader aside={${aside}} /><PageBody />`;
    expect(rules("pages/XPage.tsx", header(use))).toEqual(["header-back-link"]);
    expect(rules("pages/XPage.tsx", header("<Other />"))).toEqual([]);
  });

  it.each([
    [
      "a name inside a string",
      `const add = <Link>{t("terms.back")}</Link>;`,
      `<B>{t("terms.add")}</B>`,
    ],
    [
      "an assignment inside a string",
      `go("/x?walkin=true"); f(t("terms.back"));`,
      "<B on={walkin} />",
    ],
    [
      "a default parameter",
      `function Row({ size = 4 }) { return size; } function Err() { return t("terms.back"); }`,
      "<B size={size} />",
    ],
  ])("does not follow %s", (_kind, declaration, aside) => {
    const source = `${declaration} <PageHeader aside={${aside}} /><PageBody />`;
    expect(rules("pages/XPage.tsx", source)).toEqual([]);
  });

  it("follows a back link held in a variable, after a JSX description", () => {
    const source = `const back = <Link to="/s">{t("terms.back")}</Link>;
      <PageHeader description={<Line />} aside={back} /><PageBody />`;
    expect(rules("pages/XPage.tsx", source)).toEqual(["header-back-link"]);
  });

  it("rejects a back link in the header aside", () => {
    const header = (key: string) =>
      `<PageHeader aside={<Link to="/s">{t("${key}")}</Link>} /><PageBody />`;
    expect(rules("pages/XPage.tsx", header("terms.back"))).toEqual(["header-back-link"]);
    expect(rules("pages/XPage.tsx", header("terms.add"))).toEqual([]);
  });
});

describe("pageStyleRules", () => {
  const styles = (css: string, file = "pages/XPage.module.css") =>
    pageStyleRules(file, css).map((o) => o.rule);

  it("sees every root rule, child caps and rules inside a media query", () => {
    expect(styles(".page { color: red; }\n.container { max-width: 40rem; }")).toHaveLength(1);
    expect(styles(".layout { max-width: 800px; }")).toHaveLength(1);
    expect(styles(".page > :not(.wide) { max-inline-size: 48rem; }")).toHaveLength(1);
    expect(styles(".page > :not(.wide, .full) { max-width: 48rem; }")).toHaveLength(1);
    expect(styles(".page > :not(:has(.wide)) { max-width: 48rem; }")).toHaveLength(1);
    expect(styles(".page > * + * { max-width: 40rem; }")).toHaveLength(1);
    expect(styles("@media (min-width: 768px) { .page { max-width: 40rem; } }")).toHaveLength(1);
  });

  it("rejects a width cap or centring on a dashboard page root", () => {
    expect(styles(".page { max-inline-size: 48rem; }")).toEqual(["custom-page-width"]);
    expect(styles(".container {\n  margin-inline: auto;\n}")).toEqual(["custom-page-width"]);
    expect(styles(".card { max-inline-size: 16rem; }")).toEqual([]);
    expect(styles(".page > .card .thumb { max-inline-size: 16rem; }")).toEqual([]);
    expect(styles(".page { max-width: 28rem; }", "pages/InvitePage.module.css")).toEqual([]);
  });
});
