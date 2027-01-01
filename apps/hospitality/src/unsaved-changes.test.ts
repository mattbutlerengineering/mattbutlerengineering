import { globSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/** ADR-100: a dialog or drawer with a form in it tells rialto when the form is dirty. */
const SURFACE = /<(?:Dialog|Drawer)\s/;
const FIELD = /<(?:Input|TextArea|Select|DatePicker|TimePicker)\s/;

/** Files where nothing typed would be lost, and why. */
const NOTHING_TO_LOSE: Record<string, string> = {
  "components/CommandPalette.tsx": "a search box",
  "components/availability/GoToDateDialog.tsx": "one date, picked again in a tap",
  "components/availability/ReopenClosureDialog.tsx": "one choice, picked again in a tap",
  "components/availability/UseScheduleDialog.tsx": "one choice, picked again in a tap",
  "components/availability/TonightControl.tsx": "its choices stay when the drawer closes",
  "components/booking-widget/GuestConciergeSheet.tsx": "its draft stays when the sheet closes",
  "pages/EventRequestDetailPage.tsx": "the field is on the page, not in the dialog",
};

describe("dialogs with a form in them", () => {
  it("say whether it has unsaved changes", () => {
    const files = globSync("**/*.tsx", { cwd: __dirname }).filter((f) => !f.includes(".test."));
    const forms = files.filter((file) => {
      const source = readFileSync(join(__dirname, file), "utf8");
      return SURFACE.test(source) && FIELD.test(source);
    });
    const silent = forms.filter(
      (file) =>
        !(file in NOTHING_TO_LOSE) &&
        !readFileSync(join(__dirname, file), "utf8").includes("hasUnsavedChanges=")
    );
    expect(forms.length).toBeGreaterThan(10);
    expect(silent).toEqual([]);
  });
});
