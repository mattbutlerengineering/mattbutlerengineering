import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { axe } from "vitest-axe";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Venue } from "@mbe/types";
import type * as LogoPaletteCanvas from "../../lib/logo-palette-canvas.js";
import { VenueContext, type VenueContextValue } from "../../contexts/venue-context-object.js";
import { VenueThemeCard } from "./VenueThemeCard.js";

const update = vi.fn();
const extractTheme = vi.fn();
vi.mock("../../hooks/useApiClient.js", () => ({
  useApiClient: () => ({ venues: { update, extractTheme } }),
}));

const role = vi.hoisted(() => ({ isManager: true }));
vi.mock("../../hooks/useIsManager.js", () => ({ useIsManager: () => role.isManager }));

const readLogoPalette = vi.fn();
vi.mock("../../lib/logo-palette-canvas.js", async (importOriginal) => ({
  ...(await importOriginal<typeof LogoPaletteCanvas>()),
  readLogoPalette: (...args: unknown[]) => readLogoPalette(...args),
}));

const AXE = { rules: { "color-contrast": { enabled: false } } };

const venue: Venue = {
  id: "v1",
  venueGroupId: null,
  name: "V",
  slug: "v",
  ianaTimezone: "UTC",
  currencyCode: "USD",
  operatingHours: null,
  settings: { maxPartySize: 8 },
  createdAt: "",
  updatedAt: "",
};
const ctx: VenueContextValue = {
  venues: [venue],
  selectedVenueId: "v1",
  selectedVenue: venue,
  setVenueId: () => {},
  isLoading: false,
  venuesError: null,
  isMultiVenue: false,
  refetchVenues: async () => {},
};

function setup() {
  return render(
    <main>
      <QueryClientProvider client={new QueryClient()}>
        <VenueContext.Provider value={ctx}>
          <VenueThemeCard />
        </VenueContext.Provider>
      </QueryClientProvider>
    </main>
  );
}

const accent = () => screen.getByLabelText("Accent colour");
const hover = () => screen.getByLabelText("Accent hover colour");
const save = () => screen.getByRole("button", { name: "Save theme" });

/** Pick a logo through the file input rialto's ImageUpload keeps hidden. */
function pickLogo(container: HTMLElement, type = "image/png") {
  const input = container.querySelector('input[type="file"]');
  if (!input) throw new Error("no file input rendered");
  fireEvent.change(input, { target: { files: [new File(["x"], "logo.png", { type })] } });
}

beforeEach(() => {
  update.mockReset().mockResolvedValue(venue);
  extractTheme.mockReset().mockResolvedValue({
    colors: [
      { hex: "#7a1f3d", source: "css-variable" },
      { hex: "#f2c94c", source: "frequent" },
    ],
    fonts: [],
    logos: [],
  });
  readLogoPalette.mockReset().mockResolvedValue({ ok: true, palette: ["#7a1f3d", "#1ec81e"] });
});

describe("VenueThemeCard", () => {
  it("has no axe violations", async () => {
    const { container } = setup();
    expect((await axe(container, AXE)).violations).toEqual([]);
  });

  it("saves a readable manual palette alongside existing settings", async () => {
    setup();
    fireEvent.change(accent(), { target: { value: "#7a1f3d" } });
    fireEvent.change(hover(), { target: { value: "#8c2a4a" } });
    fireEvent.click(screen.getByRole("button", { name: "Save theme" }));
    await waitFor(() => expect(update).toHaveBeenCalled());
    expect(update).toHaveBeenCalledWith("v1", {
      settingsPatch: {
        theme: { accent: "#7a1f3d", accentHover: "#8c2a4a", source: "manual" },
      },
    });
  });

  it("updates the preview as colours are typed", () => {
    setup();
    fireEvent.change(accent(), { target: { value: "#7a1f3d" } });
    fireEvent.change(hover(), { target: { value: "#8c2a4a" } });
    expect(screen.getByTestId("theme-preview").style.getPropertyValue("--rialto-accent")).toBe(
      "#7a1f3d"
    );
  });

  it("blocks saving an unreadable palette and says why", () => {
    setup();
    fireEvent.change(accent(), { target: { value: "#808080" } });
    fireEvent.change(hover(), { target: { value: "#888888" } });
    expect(screen.getByRole("alert")).toHaveTextContent(/contrast/i);
    expect(screen.getByRole("button", { name: "Save theme" })).toBeDisabled();
    expect(update).not.toHaveBeenCalled();
  });

  it("blocks saving malformed hex", () => {
    setup();
    fireEvent.change(accent(), { target: { value: "purple" } });
    expect(save()).toBeDisabled();
  });
});

describe("VenueThemeCard — palette from a logo", () => {
  it("fills the palette from the logo and saves it as extracted", async () => {
    const { container } = setup();
    pickLogo(container);
    await waitFor(() => expect(accent()).toHaveValue("#7a1f3d"));
    expect(hover()).toHaveValue("#8a3a54");

    fireEvent.click(save());
    await waitFor(() => expect(update).toHaveBeenCalled());
    expect(update).toHaveBeenCalledWith("v1", {
      settingsPatch: {
        theme: { accent: "#7a1f3d", accentHover: "#8a3a54", source: "extracted" },
      },
    });
  });

  it("flips the source to manual once the operator adjusts a colour", async () => {
    const { container } = setup();
    pickLogo(container);
    await waitFor(() => expect(accent()).toHaveValue("#7a1f3d"));

    fireEvent.change(accent(), { target: { value: "#10203a" } });
    fireEvent.click(save());
    await waitFor(() => expect(update).toHaveBeenCalled());
    expect(update).toHaveBeenCalledWith("v1", {
      settingsPatch: {
        theme: { accent: "#10203a", accentHover: "#8a3a54", source: "manual" },
      },
    });
  });

  it("blocks saving an unreadable extracted palette exactly as a manual one", async () => {
    readLogoPalette.mockResolvedValue({ ok: true, palette: ["#808080"] });
    const { container } = setup();
    pickLogo(container);
    await waitFor(() => expect(accent()).toHaveValue("#808080"));

    expect(screen.getByText(/contrast/i)).toBeInTheDocument();
    expect(save()).toBeDisabled();
    expect(update).not.toHaveBeenCalled();
  });

  it("says so when the logo holds no usable colour, and leaves the fields alone", async () => {
    readLogoPalette.mockResolvedValue({ ok: true, palette: [] });
    const { container } = setup();
    pickLogo(container);
    await waitFor(() => expect(screen.getByText(/no usable colours/i)).toBeInTheDocument());
    expect(accent()).toHaveValue("");
  });

  it("reports a logo it could not read", async () => {
    readLogoPalette.mockResolvedValue({ ok: false, reason: "decode-failed" });
    const { container } = setup();
    pickLogo(container);
    await waitFor(() => expect(screen.getByText(/couldn't be read/i)).toBeInTheDocument());
  });

  it("reports a file type that is not an image rialto accepts", async () => {
    const { container } = setup();
    pickLogo(container, "image/gif");
    await waitFor(() => expect(screen.getByRole("alert")).toBeInTheDocument());
    expect(readLogoPalette).not.toHaveBeenCalled();
  });
});

const urlInput = () => screen.getByLabelText("Your website");
const findOut = () => screen.getByRole("button", { name: "Find brand colours" });

async function extractFromSite() {
  fireEvent.change(urlInput(), { target: { value: "https://example.com" } });
  fireEvent.click(findOut());
  await screen.findByRole("group", { name: "Colours from your website" });
}

describe("VenueThemeCard — match my website", () => {
  it("shows candidates; picking one previews it and saves as extracted", async () => {
    setup();
    await extractFromSite();
    expect(extractTheme).toHaveBeenCalledWith("v1", "https://example.com");
    fireEvent.click(screen.getByRole("button", { name: "Use #7a1f3d" }));
    expect(accent()).toHaveValue("#7a1f3d");
    fireEvent.click(save());
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expect(update).toHaveBeenCalledWith("v1", {
      settingsPatch: {
        theme: expect.objectContaining({ accent: "#7a1f3d", source: "extracted" }),
      },
    });
  });

  it("a failed extract says so and leaves the manual path saving", async () => {
    extractTheme.mockRejectedValue(new Error("boom"));
    setup();
    fireEvent.change(urlInput(), { target: { value: "https://example.com" } });
    fireEvent.click(findOut());
    expect(await screen.findByText(/couldn.t read that website/i)).toBeInTheDocument();
    fireEvent.change(accent(), { target: { value: "#7a1f3d" } });
    fireEvent.change(hover(), { target: { value: "#8c2a4a" } });
    fireEvent.click(save());
    await waitFor(() => expect(update).toHaveBeenCalled());
  });

  it("no candidates shows a thin-result message", async () => {
    extractTheme.mockResolvedValue({ colors: [], fonts: [], logos: [] });
    setup();
    fireEvent.change(urlInput(), { target: { value: "https://example.com" } });
    fireEvent.click(findOut());
    expect(await screen.findByText(/no brand colours/i)).toBeInTheDocument();
  });

  it("a rate-limited extract asks to retry later", async () => {
    extractTheme.mockRejectedValue({
      category: "rateLimited",
      name: "ApiClientError",
      message: "429",
      problemDetails: { status: 429 },
    });
    setup();
    fireEvent.change(urlInput(), { target: { value: "https://example.com" } });
    fireEvent.click(findOut());
    expect(await screen.findByText(/try again in a minute/i)).toBeInTheDocument();
  });

  it("a failing-contrast candidate is flagged and an adjusted shade offered", async () => {
    extractTheme.mockResolvedValue({
      colors: [{ hex: "#808080", source: "frequent" }],
      fonts: [],
      logos: [],
    });
    setup();
    await extractFromSite();
    fireEvent.click(screen.getByRole("button", { name: "Use #808080" }));
    expect(screen.getByRole("alert")).toHaveTextContent(/contrast/i);
    expect(save()).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: /Use a readable shade/ }));
    expect(save()).toBeEnabled();
    expect(accent()).not.toHaveValue("#808080");
  });

  it("ignores a stale response after the URL was edited", async () => {
    let resolveFirst: (v: unknown) => void = () => {};
    extractTheme.mockReturnValueOnce(new Promise((r) => (resolveFirst = r)));
    setup();
    fireEvent.change(urlInput(), { target: { value: "https://old.example" } });
    fireEvent.click(findOut());
    fireEvent.change(urlInput(), { target: { value: "https://new.example" } });
    resolveFirst({ colors: [{ hex: "#7a1f3d", source: "frequent" }], fonts: [], logos: [] });
    await waitFor(() => expect(findOut()).toBeEnabled());
    expect(screen.queryByRole("group", { name: "Colours from your website" })).toBeNull();
  });

  it("resets draft theme state when switching venues", () => {
    const venue2: Venue = {
      ...venue,
      id: "v2",
      name: "V2",
      slug: "v2",
      settings: {
        theme: { accent: "#123456", accentHover: "#234567", source: "manual" },
      },
    };
    const qc = new QueryClient();
    const { rerender } = render(
      <main>
        <QueryClientProvider client={qc}>
          <VenueContext.Provider value={ctx}>
            <VenueThemeCard />
          </VenueContext.Provider>
        </QueryClientProvider>
      </main>
    );

    fireEvent.change(accent(), { target: { value: "#abcdef" } });
    fireEvent.change(urlInput(), { target: { value: "https://v1.example" } });

    rerender(
      <main>
        <QueryClientProvider client={qc}>
          <VenueContext.Provider value={{ ...ctx, selectedVenueId: "v2", selectedVenue: venue2 }}>
            <VenueThemeCard />
          </VenueContext.Provider>
        </QueryClientProvider>
      </main>
    );

    expect(accent()).toHaveValue("#123456");
    expect(urlInput()).toHaveValue("");
  });

  it("has no axe violations with candidates showing", async () => {
    const { container } = setup();
    await extractFromSite();
    expect((await axe(container, AXE)).violations).toEqual([]);
  });
});

describe("VenueThemeCard for a Host", () => {
  it("renders nothing, because the API would refuse the save", () => {
    role.isManager = false;
    setup();
    expect(screen.queryByRole("button", { name: "Save theme" })).toBeNull();
    role.isManager = true;
  });
});
