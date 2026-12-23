import { describe, expect, it } from "vitest";
import { decodeHtmlEntities } from "../lib/decode-html-entities.mjs";

describe("decodeHtmlEntities", () => {
  it("decodes the named entities that appear in shipped story titles", () => {
    expect(decodeHtmlEntities("form &amp; composite input catalogs")).toBe(
      "form & composite input catalogs"
    );
    expect(decodeHtmlEntities("stale-data banner (&gt;48h)")).toBe("stale-data banner (>48h)");
    expect(decodeHtmlEntities("&lt;Component&gt; &quot;label&quot; &#39;hint&#39;")).toBe(
      `<Component> "label" 'hint'`
    );
  });

  it("decodes decimal and hex numeric entities", () => {
    expect(decodeHtmlEntities("caf&#233; &#x26; bar")).toBe("café & bar");
  });

  it("leaves already-decoded text unchanged", () => {
    expect(decodeHtmlEntities("form & composite")).toBe("form & composite");
    expect(decodeHtmlEntities("plain title")).toBe("plain title");
  });

  it("decodes once so double-escaped text stays single-escaped", () => {
    expect(decodeHtmlEntities("keep &amp;amp; literal")).toBe("keep &amp; literal");
    expect(decodeHtmlEntities("&amp;lt;script&amp;gt;")).toBe("&lt;script&gt;");
  });

  it("leaves unknown or incomplete entities unchanged", () => {
    expect(decodeHtmlEntities("AT&T and &nbsp; and &amp")).toBe("AT&T and &nbsp; and &amp");
  });
});
