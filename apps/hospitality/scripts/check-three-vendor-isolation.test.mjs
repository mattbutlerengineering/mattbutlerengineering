import { describe, expect, it } from "vitest";
import { findThreeVendorLeaks } from "./check-three-vendor-isolation.mjs";

const CLEAN_HTML = '<script type="module" src="/hospitality/assets/index-Ab12.js"></script>';

describe("findThreeVendorLeaks", () => {
  it("passes when only the passage scene chunk imports three-vendor", () => {
    expect(
      findThreeVendorLeaks({
        indexHtml: CLEAN_HTML,
        chunks: {
          "index-Ab12.js": 'const L=()=>import("./passage-scene-Qq1.js");',
          "passage-scene-Qq1.js": 'import{Scene}from"./three-vendor-Zz9.js";',
          "three-vendor-Zz9.js": "export{x as Scene};",
        },
      })
    ).toEqual([]);
  });

  it("reports a modulepreload of three-vendor in index.html", () => {
    const leaks = findThreeVendorLeaks({
      indexHtml:
        CLEAN_HTML + '<link rel="modulepreload" href="/hospitality/assets/three-vendor-Zz9.js">',
      chunks: {},
    });
    expect(leaks).toEqual([expect.stringContaining("index.html")]);
  });

  it("reports any other chunk that statically imports three-vendor", () => {
    const leaks = findThreeVendorLeaks({
      indexHtml: CLEAN_HTML,
      chunks: { "AvailabilityPage-Aa1.js": 'import{Scene}from"./three-vendor-Zz9.js";' },
    });
    expect(leaks).toEqual([expect.stringContaining("AvailabilityPage-Aa1.js")]);
  });

  it("ignores a dynamic import of three-vendor", () => {
    expect(
      findThreeVendorLeaks({
        indexHtml: CLEAN_HTML,
        chunks: { "x-1.js": 'const t=()=>import("./three-vendor-Zz9.js");' },
      })
    ).toEqual([]);
  });
});
