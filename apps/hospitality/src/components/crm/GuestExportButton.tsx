import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button, useToast } from "@mattbutlerengineering/rialto";
import { describeApiError } from "../../lib/describe-api-error.js";
import { useApiClient } from "../../hooks/useApiClient.js";

/** Hands the CSV text to the browser as a file download. */
function downloadCsv(csv: string, filename: string): void {
  // Excel reads a CSV in a legacy code page unless it starts with a byte-order
  // mark (#14384). It goes on here: `response.text()` strips one sent by the server.
  const blob = new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  // The browser's download manager reads the blob's bytes a moment after
  // `click()` returns, not before — revoking synchronously can lose the
  // only reference to the data and produce an empty/broken file.
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

/**
 * Exports the venue's guest list as CSV (#13704). The server is the authority: it answers 403
 * to anyone below manager, which surfaces here as the error toast.
 */
export function GuestExportButton({ venueId }: { venueId: string }) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const api = useApiClient();
  const [isExporting, setIsExporting] = useState(false);
  const exportingRef = useRef(false);

  const handleExport = async () => {
    if (exportingRef.current) return;
    exportingRef.current = true;
    setIsExporting(true);
    try {
      const csv = await api.guests.exportCsv({ venueId });
      downloadCsv(csv, "guests.csv");
    } catch (error) {
      toast({
        title: t("guests.export.failed"),
        description: describeApiError(error, t).detail,
        variant: "error",
      });
    } finally {
      exportingRef.current = false;
      setIsExporting(false);
    }
  };

  return (
    <Button
      variant="secondary"
      onClick={handleExport}
      isLoading={isExporting}
      loadingText={t("guests.export.exporting")}
    >
      {t("guests.export.button")}
    </Button>
  );
}
