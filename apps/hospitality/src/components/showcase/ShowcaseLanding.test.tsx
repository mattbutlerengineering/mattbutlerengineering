import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { useAuth } from "@mbe/auth/react";
import { ShowcaseLanding } from "./ShowcaseLanding.js";
import { ROADMAP, SCENES } from "./service-night.js";
import enUS from "../../i18n/catalogs/en-US.json";

vi.mock("@mbe/auth/react", () => ({ useAuth: vi.fn() }));

const copy = enUS.showcase;
const signIn = vi.fn();

/** jsdom has no IntersectionObserver; the scenes' reveal hooks and the hero's pause both use one. */
function stubObservers() {
  const callbacks: IntersectionObserverCallback[] = [];
  class CapturingObserver {
    constructor(callback: IntersectionObserverCallback) {
      callbacks.push(callback);
    }
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
    takeRecords(): IntersectionObserverEntry[] {
      return [];
    }
  }
  vi.stubGlobal("IntersectionObserver", CapturingObserver);
  return { callbacks };
}

describe("ShowcaseLanding", () => {
  let observers: ReturnType<typeof stubObservers>;
  let noCanvas: { mockRestore: () => void };

  beforeEach(() => {
    signIn.mockReset();
    vi.mocked(useAuth).mockReturnValue({
      signIn,
      activeNavigator: undefined,
    } as unknown as ReturnType<typeof useAuth>);
    observers = stubObservers();
    // src/test/setup.ts stubs a text-measuring 2D context for axe. Nothing on
    // the landing should paint on it, so it gets what real jsdom gives: none.
    noCanvas = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    noCanvas.mockRestore();
  });

  it("has one h1 and an h2 for every later scene, in clock order", () => {
    render(<ShowcaseLanding />);
    expect(screen.getAllByRole("heading", { level: 1 }).map((h) => h.textContent)).toEqual([
      copy.scenes.hero.heading,
    ]);
    expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual(
      SCENES.slice(1).map((scene) => copy.scenes[scene.id].heading)
    );
  });

  it("stamps each scene with its clock time", () => {
    const { container } = render(<ShowcaseLanding />);
    for (const scene of SCENES.slice(1)) {
      const section = container.querySelector(`[data-scene="${scene.id}"]`);
      expect(section?.querySelector("time")?.textContent, scene.id).toBe(scene.time);
    }
  });

  it("gives every scene after the hero its own anchor, and no id repeats", () => {
    const { container } = render(<ShowcaseLanding />);
    for (const scene of SCENES.slice(1)) {
      const matches = container.querySelectorAll(`[id="${scene.id}"]`);
      expect(matches, scene.id).toHaveLength(1);
      expect(matches[0]?.getAttribute("data-scene"), scene.id).toBe(scene.id);
    }
    const ids = [...container.querySelectorAll("[id]")].map((el) => el.id);
    expect(ids.filter((id, i) => ids.indexOf(id) !== i)).toEqual([]);
  });

  it("marks every concept as a concept and every shipped claim as live", () => {
    render(<ShowcaseLanding />);
    for (const claim of [...SCENES.flatMap((scene) => scene.claims), ...ROADMAP]) {
      const item = screen.getByTestId(`claim-${claim.id}`);
      const expected = claim.status === "concept" ? copy.status.concept : copy.status.shipped;
      const unexpected = claim.status === "concept" ? copy.status.shipped : copy.status.concept;
      expect(within(item).getByText(expected), claim.id).toBeInTheDocument();
      expect(within(item).queryByText(unexpected), claim.id).toBeNull();
    }
  });

  it("keeps the sign-in contract: the login prompt, and exactly one button named Sign In", () => {
    render(<ShowcaseLanding />);
    expect(screen.getByTestId("login-prompt")).toBeInTheDocument();
    // Playwright's getByRole name match is a case-insensitive substring, so
    // match the same way: a second "sign in…" button would break auth.spec.ts.
    const signInButtons = screen.getAllByRole("button", { name: /sign in/i });
    expect(signInButtons).toHaveLength(1);

    fireEvent.click(signInButtons[0]!);
    expect(signIn).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: copy.morning.open }));
    expect(signIn).toHaveBeenCalledTimes(2);
  });

  it("takes a new owner from the first screen to setting up a venue (#15402)", () => {
    render(<ShowcaseLanding />);
    const hero = screen.getByTestId("paper-night");
    fireEvent.click(within(hero).getByRole("button", { name: "Open a venue" }));
    expect(signIn).toHaveBeenCalledExactlyOnceWith({ returnTo: "/onboarding" });
  });

  it("titles the document as the sign-in gate does, and hands the title back on leaving", () => {
    document.title = "Dashboard - Matt Butler Engineering";
    const { unmount } = render(<ShowcaseLanding />);
    expect(document.title).toBe("Hospitality - Matt Butler Engineering");
    unmount();
    expect(document.title).toBe("Dashboard - Matt Butler Engineering");
  });

  it("lets the visitor confirm the terrace block, then undo it", () => {
    render(<ShowcaseLanding />);
    const chat = screen.getByRole("region", { name: copy.assistant.label });

    fireEvent.click(within(chat).getByRole("button", { name: copy.assistant.confirm }));
    expect(within(chat).getByText(copy.assistant.done)).toBeInTheDocument();
    expect(within(chat).queryByRole("button", { name: copy.assistant.confirm })).toBeNull();

    fireEvent.click(within(chat).getByRole("button", { name: copy.assistant.undo }));
    expect(within(chat).getByText(copy.assistant.proposal)).toBeInTheDocument();
  });

  it("tells the host stand when the guest is running late, then when they arrive", () => {
    render(<ShowcaseLanding />);
    const hostStand = screen.getByRole("status", { name: copy.guest.hostStand });
    expect(hostStand).toHaveTextContent(copy.guest.waiting);

    fireEvent.click(screen.getByRole("button", { name: copy.guest.late }));
    expect(hostStand).toHaveTextContent(copy.guest.runningLate);

    fireEvent.click(screen.getByRole("button", { name: copy.guest.here }));
    expect(hostStand).toHaveTextContent(copy.guest.arrived);
  });

  it("lists the rush as tables with their bookings, not only as a picture", () => {
    render(<ShowcaseLanding />);
    const chart = screen.getByRole("list", { name: copy.rush.chartLabel });
    expect(within(chart).getByText("Table 7")).toBeInTheDocument();
    expect(within(chart).getByText("Haddad, party of 6, 19:30, running late")).toBeInTheDocument();
    expect(within(chart).getByText("Walk-in, party of 3, 18:15, finished")).toBeInTheDocument();
  });

  it("holds the visitor's theme for the whole page and reports it to the shell", () => {
    const onSkyChange = vi.fn();
    const { container, unmount } = render(<ShowcaseLanding onSkyChange={onSkyChange} />);
    const page = container.querySelector("[data-sky]");
    expect(page).toHaveAttribute("data-theme", "light");
    expect(onSkyChange).toHaveBeenLastCalledWith("light");

    unmount();
    expect(onSkyChange).toHaveBeenLastCalledWith(null);
  });

  it("keeps the whole page dark when the visitor has chosen dark mode", () => {
    const onSkyChange = vi.fn();
    const { container } = render(
      <ShowcaseLanding preferredTheme="dark" onSkyChange={onSkyChange} />
    );
    expect(container.querySelector("[data-sky]")).toHaveAttribute("data-theme", "dark");
    expect(onSkyChange).toHaveBeenLastCalledWith("dark");
  });

  it("does not change the theme when scenes scroll into view", () => {
    const onSkyChange = vi.fn();
    const { container } = render(<ShowcaseLanding onSkyChange={onSkyChange} />);
    const callsBefore = onSkyChange.mock.calls.length;
    const doors = container.querySelector('[data-scene="doors"]');
    act(() =>
      observers.callbacks.forEach((callback) =>
        callback(
          [{ isIntersecting: true, target: doors } as unknown as IntersectionObserverEntry],
          {} as IntersectionObserver
        )
      )
    );
    expect(container.querySelector("[data-sky]")).toHaveAttribute("data-theme", "light");
    expect(onSkyChange).toHaveBeenCalledTimes(callsBefore);
  });

  it("keeps the doors sign open", () => {
    render(<ShowcaseLanding />);
    expect(screen.getByRole("img", { name: copy.doors.open })).toBeInTheDocument();
  });

  it("opens on the paper night hero", () => {
    render(<ShowcaseLanding />);
    const hero = screen.getByTestId("paper-night");
    expect(within(hero).getByRole("heading", { level: 1 })).toHaveTextContent(
      copy.scenes.hero.heading
    );
  });

  describe("a deep link to a scene", () => {
    afterEach(() => {
      window.history.replaceState(null, "", "/");
    });

    it("scrolls to the scene and moves focus to it", () => {
      const scrollIntoView = vi.fn();
      Element.prototype.scrollIntoView = scrollIntoView;
      window.history.replaceState(null, "", "/#doors");
      const { container } = render(<ShowcaseLanding />);
      const doors = container.querySelector('[data-scene="doors"]');
      expect(scrollIntoView).toHaveBeenCalledTimes(1);
      expect(doors).toHaveFocus();
    });

    it("ignores a hash that is not a scene", () => {
      const scrollIntoView = vi.fn();
      Element.prototype.scrollIntoView = scrollIntoView;
      window.history.replaceState(null, "", "/#nothing-here");
      render(<ShowcaseLanding />);
      expect(scrollIntoView).not.toHaveBeenCalled();
    });
  });
});
