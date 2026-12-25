import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import { GroupRecognitionCard } from "./GroupRecognitionCard.js";

const mockGet = vi.fn();
const mockEnable = vi.fn();
const mockRevoke = vi.fn();

vi.mock("../../hooks/usePublicApiClient.js", () => ({
  usePublicApiClient: () => ({
    reservations: {
      getManagedGroupRecognition: mockGet,
      enableManagedGroupRecognition: mockEnable,
      revokeManagedGroupRecognition: mockRevoke,
    },
  }),
}));

describe("GroupRecognitionCard", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders nothing when group recognition is unavailable", async () => {
    mockGet.mockResolvedValueOnce({
      available: false,
      groupName: null,
      consented: false,
      consentedAt: null,
      revokedAt: null,
    });

    const { container } = render(<GroupRecognitionCard token="tok-1" />);
    await waitFor(() => expect(mockGet).toHaveBeenCalledWith("tok-1"));
    expect(container).toBeEmptyDOMElement();
  });

  it("renders opt-in state and enables recognition on click", async () => {
    mockGet.mockResolvedValueOnce({
      available: true,
      groupName: "Harbor Group",
      consented: false,
      consentedAt: null,
      revokedAt: null,
    });
    mockEnable.mockResolvedValueOnce({
      available: true,
      groupName: "Harbor Group",
      consented: true,
      consentedAt: "2026-12-25T12:00:00.000Z",
      revokedAt: null,
    });

    render(<GroupRecognitionCard token="tok-1" />);

    expect(await screen.findByText(/Harbor Group/)).toBeInTheDocument();
    expect(screen.getByText(/Staff notes, visit history, and contact details/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Enable recognition" }));

    await waitFor(() => expect(mockEnable).toHaveBeenCalledWith("tok-1"));
    expect(await screen.findByText("Enabled")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(
      "Recognition enabled across sister venues."
    );
  });

  it("renders active state and revokes consent in 1 tap", async () => {
    mockGet.mockResolvedValueOnce({
      available: true,
      groupName: "Harbor Group",
      consented: true,
      consentedAt: "2026-12-25T12:00:00.000Z",
      revokedAt: null,
    });
    mockRevoke.mockResolvedValueOnce({
      available: true,
      groupName: "Harbor Group",
      consented: false,
      consentedAt: "2026-12-25T12:00:00.000Z",
      revokedAt: "2026-12-25T13:00:00.000Z",
    });

    render(<GroupRecognitionCard token="tok-1" />);

    expect(await screen.findByText("Enabled")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Turn off recognition" }));

    await waitFor(() => expect(mockRevoke).toHaveBeenCalledWith("tok-1"));
    expect(await screen.findByRole("button", { name: "Enable recognition" })).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Recognition turned off.");
  });

  it("shows an error alert when toggling fails", async () => {
    mockGet.mockResolvedValueOnce({
      available: true,
      groupName: "Harbor Group",
      consented: false,
      consentedAt: null,
      revokedAt: null,
    });
    mockEnable.mockRejectedValueOnce(new Error("boom"));

    render(<GroupRecognitionCard token="tok-1" />);

    fireEvent.click(await screen.findByRole("button", { name: "Enable recognition" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Preference not saved");
  });

  it("hides cleanly when status fetch fails", async () => {
    mockGet.mockRejectedValueOnce(new Error("network"));

    const { container } = render(<GroupRecognitionCard token="tok-1" />);
    await waitFor(() => expect(mockGet).toHaveBeenCalledWith("tok-1"));
    expect(container).toBeEmptyDOMElement();
  });
});
