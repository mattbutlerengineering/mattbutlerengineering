import { describe, expect, it } from "vitest";
import { codeSplitting, manualChunks, reactVendorGroup } from "./vite.manualChunks";

// Realistic pnpm-resolved module ids: `.pnpm/<pkg>@<version>/node_modules/<pkg>/...`
const reactDomId =
  "/repo/node_modules/.pnpm/react-dom@19.2.0_react@19.2.0/node_modules/react-dom/index.js";
const reactId = "/repo/node_modules/.pnpm/react@19.2.0/node_modules/react/index.js";
const sentryReactId =
  "/repo/node_modules/.pnpm/@sentry+react@9.12.0_react@19.2.0/node_modules/@sentry/react/build/esm/index.js";
const sentryCoreId =
  "/repo/node_modules/.pnpm/@sentry+core@9.12.0/node_modules/@sentry/core/build/esm/index.js";
const jsonRenderReactId =
  "/repo/node_modules/.pnpm/@json-render+react@1.0.0/node_modules/@json-render/react/index.js";
const jsonRenderCoreId =
  "/repo/node_modules/.pnpm/@json-render+core@1.0.0/node_modules/@json-render/core/index.js";

describe("manualChunks", () => {
  it("routes react and react-dom to react-vendor", () => {
    expect(manualChunks(reactId)).toBe("react-vendor");
    expect(manualChunks(reactDomId)).toBe("react-vendor");
  });

  // react-dom and react-reconciler (konva's) both require `scheduler`. Left
  // unrouted it lands in canvas-vendor, so react-vendor imports canvas-vendor
  // and every page, including guest booking, downloads konva (#9891).
  it("routes scheduler to react-vendor, not canvas-vendor", () => {
    const schedulerId = "/repo/node_modules/.pnpm/scheduler@0.27.0/node_modules/scheduler/index.js";
    expect(manualChunks(schedulerId)).toBe("react-vendor");
  });

  // Rolldown lets the konva group claim react-dom's dependencies unless a
  // react-vendor group of higher priority claims them first.
  it("gives react-vendor its own higher-priority group ahead of the catch-all", () => {
    expect(codeSplitting.groups[0]).toBe(reactVendorGroup);
    expect(codeSplitting.groups[1]?.name).toBe(manualChunks);
    expect(reactVendorGroup.priority).toBeGreaterThan(0);
    const schedulerId = "/repo/node_modules/.pnpm/scheduler@0.27.0/node_modules/scheduler/index.js";
    expect(reactVendorGroup.test(schedulerId)).toBe(true);
    expect(
      reactVendorGroup.test("/repo/node_modules/.pnpm/konva@10.0.0/node_modules/konva/lib/Core.js")
    ).toBe(false);
  });

  it("does not route @sentry/react into react-vendor", () => {
    expect(manualChunks(sentryReactId)).not.toBe("react-vendor");
  });

  it("routes @sentry/* packages to sentry-vendor", () => {
    expect(manualChunks(sentryReactId)).toBe("sentry-vendor");
    expect(manualChunks(sentryCoreId)).toBe("sentry-vendor");
  });

  it("does not route @json-render/react into react-vendor", () => {
    expect(manualChunks(jsonRenderReactId)).not.toBe("react-vendor");
  });

  it("routes @json-render/* packages to json-render-vendor", () => {
    expect(manualChunks(jsonRenderReactId)).toBe("json-render-vendor");
    expect(manualChunks(jsonRenderCoreId)).toBe("json-render-vendor");
  });

  it("does not route rialto locale dictionaries into rialto-vendor (lazy per-locale chunks)", () => {
    expect(manualChunks("/repo/packages/rialto/dist/lib/i18n/locales/es-MX.js")).not.toBe(
      "rialto-vendor"
    );
    expect(manualChunks("/repo/packages/rialto/src/i18n/locales/fr-CA.ts")).not.toBe(
      "rialto-vendor"
    );
    expect(manualChunks("/repo/packages/rialto/dist/index.js")).toBe("rialto-vendor");
  });

  // Rialto builds one chunk per component under dist/lib/chunks/<Name>-<hash>.js.
  const rialtoChunk = (name: string) => `/repo/packages/rialto/dist/lib/chunks/${name}-VkCe_x4b.js`;

  it("keeps the eager rialto-vendor chunk for components staff screens use", () => {
    expect(manualChunks(rialtoChunk("Button"))).toBe("rialto-vendor");
    expect(manualChunks(rialtoChunk("NeonSign"))).toBe("rialto-vendor");
    expect(manualChunks("/repo/packages/rialto/dist/lib/rialto.js")).toBe("rialto-vendor");
  });

  it.each(["Hero", "SilkFlow", "Letterboard"])(
    "leaves %s out of rialto-vendor: only the signed-out landing uses it, so it loads with that lazy chunk",
    (name) => {
      expect(manualChunks(rialtoChunk(name))).toBeUndefined();
    }
  );

  it("does not mistake a component whose name merely starts the same way", () => {
    expect(manualChunks(rialtoChunk("HeroBanner"))).toBe("rialto-vendor");
  });

  // The Passage scene (#10475) loads three.js on demand; it needs its own chunk so
  // the lazy scene is the only importer and the initial bundle never carries it.
  it("routes three to three-vendor", () => {
    const threeId =
      "/repo/node_modules/.pnpm/three@0.187.0/node_modules/three/build/three.module.js";
    expect(manualChunks(threeId)).toBe("three-vendor");
  });
});
