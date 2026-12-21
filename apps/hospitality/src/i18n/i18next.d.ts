import "i18next";
import type enUS from "./catalogs/en-US.json";

// Typed keys: `t()` accepts only keys present in the en-US catalog.
declare module "i18next" {
  interface CustomTypeOptions {
    defaultNS: "translation";
    resources: { translation: typeof enUS };
    // en-US.json is imported as JSON (all leaf values widen to `string`), so
    // i18next's type-level `{{var}}` parser cannot extract interpolation vars
    // and only explodes tsc type instantiations across ~5,000 keys.
    parseInterpolation: false;
    strictInterpolationChecks: false;
  }
}
