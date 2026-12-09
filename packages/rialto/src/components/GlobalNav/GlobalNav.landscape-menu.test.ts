import { readFileSync } from "node:fs";
import { join } from "node:path";

// jsdom does not apply CSS modules, so the landscape cap is pinned on the source.
describe("GlobalNav mobile menu on a short viewport", () => {
  const css = readFileSync(join(__dirname, "GlobalNav.module.css"), "utf8");
  const mobile = css.slice(css.indexOf("@media (max-width: 767px)"));
  const menu = mobile.match(/\.mobileMenu \{([^}]*)\}/)?.[1] ?? "";

  it("caps the open menu to the viewport under the bar and scrolls it", () => {
    // 100vh first, so a browser that drops 100dvh still caps the panel.
    expect(menu).toMatch(
      /max-block-size:\s*calc\(100vh - var\(--rialto-space-3xl\) - 1px\);\s*max-block-size:\s*calc\(100dvh - var\(--rialto-space-3xl\) - 1px\);/
    );
    expect(menu).toMatch(/overflow-y:\s*auto/);
    expect(menu).toMatch(/overscroll-behavior:\s*contain/);
  });

  it("leaves the desktop dropdown uncapped", () => {
    const dropdown = css.match(/\.dropdownList \{([^}]*)\}/)?.[1] ?? "";
    expect(dropdown).toMatch(/position:\s*absolute/);
    expect(dropdown).not.toMatch(/max-block-size/);
    expect(dropdown).not.toMatch(/overflow-y/);
  });
});
