import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ImageUpload } from "./ImageUpload";

function createFile(name: string, size: number, type: string): File {
  const buffer = new ArrayBuffer(size);
  return new File([buffer], name, { type });
}

describe("ImageUpload", () => {
  describe("empty state", () => {
    it("renders with label and hint", () => {
      render(<ImageUpload label="Logo" hint="PNG, SVG, or JPG" />);
      expect(screen.getByText("Logo")).toBeInTheDocument();
      expect(screen.getByText("PNG, SVG, or JPG")).toBeInTheDocument();
    });

    it("renders the add icon and prompt", () => {
      render(<ImageUpload />);
      expect(screen.getByText("Add image")).toBeInTheDocument();
    });

    it("names the tile from its visible text", () => {
      render(<ImageUpload />);
      expect(screen.getByRole("button", { name: "Add image" })).toBeInTheDocument();
    });

    it("keeps the visible text in the tile name when a label is given", () => {
      render(<ImageUpload label="Logo" />);
      expect(screen.getByRole("button", { name: "Add image Logo" })).toBeInTheDocument();
    });
  });

  describe("file selection via click", () => {
    it("opens file picker on click", async () => {
      const user = userEvent.setup();
      render(<ImageUpload />);
      const tile = screen.getByRole("button");
      const input = document.querySelector("input[type='file']") as HTMLInputElement;
      const clickSpy = vi.spyOn(input, "click");

      await user.click(tile);
      expect(clickSpy).toHaveBeenCalled();
    });

    it("opens file picker on Enter key", async () => {
      const user = userEvent.setup();
      render(<ImageUpload />);
      const tile = screen.getByRole("button");
      const input = document.querySelector("input[type='file']") as HTMLInputElement;
      const clickSpy = vi.spyOn(input, "click");

      tile.focus();
      await user.keyboard("{Enter}");
      expect(clickSpy).toHaveBeenCalled();
    });

    it("opens file picker on Space key", async () => {
      const user = userEvent.setup();
      render(<ImageUpload />);
      const tile = screen.getByRole("button");
      const input = document.querySelector("input[type='file']") as HTMLInputElement;
      const clickSpy = vi.spyOn(input, "click");

      tile.focus();
      await user.keyboard(" ");
      expect(clickSpy).toHaveBeenCalled();
    });

    it("calls onChange with selected file", async () => {
      const user = userEvent.setup();
      const onChange = vi.fn();
      render(<ImageUpload onChange={onChange} />);
      const input = document.querySelector("input[type='file']") as HTMLInputElement;
      const file = createFile("logo.png", 1024, "image/png");

      await user.upload(input, file);
      expect(onChange).toHaveBeenCalledWith(file);
    });
  });

  describe("validation", () => {
    it("rejects files exceeding maxSize", async () => {
      const user = userEvent.setup();
      const onChange = vi.fn();
      const onError = vi.fn();
      render(<ImageUpload onChange={onChange} onValidationError={onError} maxSize={1024} />);
      const input = document.querySelector("input[type='file']") as HTMLInputElement;
      const bigFile = createFile("huge.png", 2048, "image/png");

      await user.upload(input, bigFile);
      expect(onChange).not.toHaveBeenCalled();
      expect(onError).toHaveBeenCalledWith(expect.stringMatching(/^File exceeds maximum size/));
    });

    it("rejects files not matching accept types via drag-and-drop", () => {
      const onChange = vi.fn();
      const onError = vi.fn();
      render(
        <ImageUpload
          onChange={onChange}
          onValidationError={onError}
          accept="image/png,image/jpeg"
        />
      );
      const tile = screen.getByRole("button");
      const pdfFile = createFile("doc.pdf", 512, "application/pdf");

      fireEvent.drop(tile, {
        dataTransfer: { files: [pdfFile] },
      });
      expect(onChange).not.toHaveBeenCalled();
      expect(onError).toHaveBeenCalledWith(expect.stringMatching(/^File type not accepted/));
    });
  });

  describe("preview state", () => {
    it("shows preview image when value is set", () => {
      render(<ImageUpload value="https://example.com/logo.png" />);
      const img = screen.getByRole("img");
      expect(img).toHaveAttribute("src", "https://example.com/logo.png");
    });

    it("shows replace button when value is set", () => {
      render(<ImageUpload value="https://example.com/logo.png" />);
      expect(screen.getByText("Replace")).toBeInTheDocument();
    });

    it("clears value and opens picker on replace click", async () => {
      const user = userEvent.setup();
      const onChange = vi.fn();
      render(<ImageUpload value="https://example.com/logo.png" onChange={onChange} />);

      const input = document.querySelector("input[type='file']") as HTMLInputElement;
      const clickSpy = vi.spyOn(input, "click");

      await user.click(screen.getByText("Replace"));
      expect(onChange).toHaveBeenCalledWith(null);
      expect(clickSpy).toHaveBeenCalled();
    });

    it("does not nest the Replace button inside a role=button tile", () => {
      const { container } = render(<ImageUpload value="https://example.com/logo.png" />);

      expect(container.querySelector('[role="button"]')).toBeNull();
      expect(screen.getAllByRole("button")).toHaveLength(1);
      expect(screen.getByRole("button", { name: "Replace" })).toBeInTheDocument();
    });

    it("disables the Replace button when the upload is disabled", () => {
      render(<ImageUpload value="https://example.com/logo.png" disabled />);
      expect(screen.getByRole("button", { name: "Replace" })).toBeDisabled();
    });
  });

  describe("uploading state", () => {
    it("shows progress bar when progress is provided", () => {
      render(<ImageUpload value="blob:logo" progress={65} />);
      const progressBar = screen.getByRole("progressbar");
      expect(progressBar).toHaveAttribute("aria-valuenow", "65");
    });
  });

  describe("done state", () => {
    it("shows checkmark when done is true", () => {
      render(<ImageUpload value="https://example.com/logo.png" done />);
      expect(screen.getByLabelText("Upload complete")).toBeInTheDocument();
    });
  });

  describe("error state", () => {
    it("shows error message", () => {
      render(<ImageUpload error="Upload failed" />);
      expect(screen.getByText("Upload failed")).toBeInTheDocument();
    });

    it("renders the error alert outside the button tile, still described by it", () => {
      render(<ImageUpload label="Logo" error="Too big" />);
      const tile = screen.getByRole("button", { name: "Add image Logo" });
      const alert = screen.getByRole("alert");
      expect(alert).toHaveTextContent("Too big");
      expect(tile).not.toContainElement(alert);
      expect(tile).toHaveAttribute("aria-describedby", alert.id);
    });

    it("points aria-describedby at an element that exists when a preview shows the error", () => {
      const { container } = render(<ImageUpload value="blob:x" error="Too big" />);
      const tile = container.querySelector("[aria-describedby]")!;
      const target = document.getElementById(tile.getAttribute("aria-describedby")!);
      expect(target).toHaveTextContent("Too big");
    });

    it("sets aria-describedby when error is present", () => {
      render(<ImageUpload error="Upload failed" />);
      const tile = screen.getByRole("button");
      expect(tile).toHaveAttribute("aria-describedby");
    });

    // The !hasPreview branch announces its error via role="alert"; the
    // hasPreview branch (replacing an existing image) must match, or a
    // screen-reader user who already picked an image never hears a
    // rejected-replacement error.
    it("announces the error via an alert region when a preview is already shown", () => {
      render(<ImageUpload value="blob:x" error="Too big" />);
      expect(screen.getByRole("alert")).toHaveTextContent("Too big");
    });

    // The hasPreview hint/error span is a keyless ternary swap at the same
    // tree position: without distinct keys, React reuses the hint's DOM node
    // for the error (an attribute mutation, not a fresh insertion) whenever a
    // hint was already showing — exactly the announcement-unreliable shape
    // #4841 removed elsewhere. A hint is this component's documented default
    // usage, so this is the realistic case, not an edge case.
    it("mounts a fresh alert node, rather than mutating the hint node, when a hint was already shown", () => {
      const { rerender } = render(<ImageUpload value="blob:x" hint="PNG, SVG, or JPG · max 2MB" />);
      const hintNode = screen.getByText("PNG, SVG, or JPG · max 2MB");

      rerender(<ImageUpload value="blob:x" hint="PNG, SVG, or JPG · max 2MB" error="Too big" />);
      const alertNode = screen.getByRole("alert");

      expect(alertNode).toHaveTextContent("Too big");
      // Role="alert" is spec-reliable only on insertion-with-content. A
      // keyless swap at the same tree position lets React reuse the hint's
      // DOM node (an attribute mutation many AT/browser pairs never
      // announce) instead of mounting a new one.
      expect(alertNode).not.toBe(hintNode);
    });
  });

  describe("disabled state", () => {
    it("prevents interaction when disabled", async () => {
      const user = userEvent.setup();
      const onChange = vi.fn();
      render(<ImageUpload disabled onChange={onChange} />);
      const tile = screen.getByRole("button");

      expect(tile).toHaveAttribute("aria-disabled", "true");
      await user.click(tile);

      const input = document.querySelector("input[type='file']") as HTMLInputElement;
      expect(input.disabled).toBe(true);
    });
  });

  describe("field metadata and disabledReason", () => {
    it("renders required marker on label and native required on file input without aria-required on button tile", () => {
      render(<ImageUpload label="Logo" required />);
      const labelEl = screen.getByText("Logo");
      const marker = labelEl.querySelector('[aria-hidden="true"]');
      expect(marker).toHaveTextContent("*");

      const input = document.querySelector("input[type='file']") as HTMLInputElement;
      expect(input).toBeRequired();

      const tile = screen.getByRole("button", { name: "Add image Logo" });
      expect(tile).not.toHaveAttribute("aria-required");
    });

    it("lets a form submit once a required upload has an image", () => {
      const { container, rerender } = render(
        <form>
          <ImageUpload label="Logo" required />
        </form>
      );
      const form = container.querySelector("form") as HTMLFormElement;
      expect(form.checkValidity()).toBe(false);

      rerender(
        <form>
          <ImageUpload label="Logo" required value="https://example.test/logo.png" />
        </form>
      );
      expect(form.checkValidity()).toBe(true);
    });

    it("renders optional text when showOptional is true and not required", () => {
      render(<ImageUpload label="Logo" showOptional />);
      expect(screen.getByText("(optional)")).toBeInTheDocument();
    });

    it("suppresses optional text when required is also true", () => {
      render(<ImageUpload label="Logo" required showOptional />);
      expect(screen.queryByText("(optional)")).not.toBeInTheDocument();
    });

    it("shows disabledReason tooltip on hover and renders lock icon when disabled", async () => {
      const user = userEvent.setup();
      const { container } = render(
        <ImageUpload label="Logo" disabled disabledReason="Locked during publish" />
      );
      expect(container.querySelector("svg.lucide-lock")).toBeInTheDocument();

      const tile = screen.getByRole("button", { name: "Add image Logo" });
      await user.hover(tile);
      expect(await screen.findByRole("tooltip")).toHaveTextContent("Locked during publish");
    });

    it("ignores disabledReason when not disabled", async () => {
      const user = userEvent.setup();
      const { container } = render(
        <ImageUpload label="Logo" disabledReason="Locked during publish" />
      );
      expect(container.querySelector("svg.lucide-lock")).not.toBeInTheDocument();

      const tile = screen.getByRole("button", { name: "Add image Logo" });
      await user.hover(tile);
      expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    });
  });

  describe("accessibility", () => {
    it("has role button on the tile", () => {
      render(<ImageUpload />);
      expect(screen.getByRole("button")).toBeInTheDocument();
    });

    it("is keyboard focusable", () => {
      render(<ImageUpload />);
      const tile = screen.getByRole("button");
      expect(tile).toHaveAttribute("tabIndex", "0");
    });

    it("passes accept to hidden file input", () => {
      render(<ImageUpload accept="image/png,image/svg+xml" />);
      const input = document.querySelector("input[type='file']") as HTMLInputElement;
      expect(input).toHaveAttribute("accept", "image/png,image/svg+xml");
    });
  });

  it("does not emit 'undefined' in tile or wrapper className", () => {
    const { container } = render(<ImageUpload label="Logo" onChange={() => {}} />);
    const allClasses = Array.from(container.querySelectorAll("[class]"))
      .map((el) => el.className)
      .join(" ");
    expect(allClasses).not.toMatch(/undefined/);
  });
});
