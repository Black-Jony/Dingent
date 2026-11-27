"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useParams, usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { ChevronDown, Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { getClientApi } from "@/lib/api/client";

export function GenBaseDownload({
  filelocs,
  dataType,
}: {
  filelocs: string[];
  dataType: "Nucleotide" | "Protein";
}) {
  const { slug } = useParams<{ slug: string }>();
  const pathname = usePathname();
  const t = useTranslations("Renderer");
  const common = useTranslations("Common");
  const radioName = useId();
  const selectionHintId = `${radioName}-selection-hint`;
  const [filetype, setFiletype] = useState<"gb" | "fasta">("gb");
  const [mode, setMode] = useState<"single" | "merged">("single");
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState(false);
  const [showSelectionHint, setShowSelectionHint] = useState(false);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);

  async function downloadFiles() {
    if (!filelocs.length || pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setDownloading(true);
    setError(false);
    try {
      const response = await getClientApi().http.post<Blob>(
        `/${encodeURIComponent(slug)}/genbase/download`,
        { filelocs, filetype, db_type: dataType, mode },
        {
          responseType: "blob",
          timeout: 240000,
          signal: controller.signal,
          headers: pathname.includes("/guest/")
            ? { Authorization: undefined }
            : undefined,
        },
      );
      if (controller.signal.aborted) return;
      const blobUrl = URL.createObjectURL(response.data);
      const link = document.createElement("a");
      link.href = blobUrl;
      link.download = `genbase-${filetype}-${mode}.zip`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      // Keep the object URL alive until the browser has started saving the file.
      window.setTimeout(() => URL.revokeObjectURL(blobUrl), 60000);
    } catch {
      if (!controller.signal.aborted) setError(true);
    } finally {
      pending.current = null;
      if (!controller.signal.aborted) setDownloading(false);
    }
  }

  return (
    <Popover>
      {!filelocs.length && showSelectionHint && (
        <span
          id={selectionHintId}
          role="status"
          className="text-sm text-muted-foreground"
        >
          {t("downloadSelectFirst")}
        </span>
      )}
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          disabled={downloading}
          aria-disabled={!filelocs.length || downloading}
          className={!filelocs.length ? "opacity-50" : undefined}
          aria-describedby={
            !filelocs.length && showSelectionHint ? selectionHintId : undefined
          }
          onClick={(event) => {
            if (!filelocs.length) {
              event.preventDefault();
              setShowSelectionHint(true);
            } else {
              setShowSelectionHint(false);
            }
          }}
        >
          <Download className="size-4" />
          {downloading ? t("downloadPreparing") : t("downloadFiles")}
          <ChevronDown className="size-4" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-64 space-y-4">
        <label className="block space-y-2 text-sm">
          <span>{t("downloadFormat")}</span>
          <select
            aria-label={t("downloadFormat")}
            value={filetype}
            disabled={downloading}
            onChange={(event) =>
              setFiletype(event.target.value as "gb" | "fasta")
            }
            className="h-9 w-full rounded-md border bg-background px-2"
          >
            <option value="gb">GBFF</option>
            <option value="fasta">FASTA</option>
          </select>
        </label>
        <fieldset disabled={downloading} className="space-y-2 text-sm">
          <legend className="sr-only">{t("downloadMode")}</legend>
          <label className="flex items-center gap-2">
            <input
              type="radio"
              name={radioName}
              value="single"
              checked={mode === "single"}
              onChange={() => setMode("single")}
            />
            {t("downloadSingle")}
          </label>
          <label className="flex items-center gap-2">
            <input
              type="radio"
              name={radioName}
              value="merged"
              checked={mode === "merged"}
              onChange={() => setMode("merged")}
            />
            {t("downloadMerged")}
          </label>
        </fieldset>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {t("downloadFailed")}
          </p>
        )}
        <Button
          size="sm"
          disabled={!filelocs.length || downloading}
          onClick={() => void downloadFiles()}
        >
          {downloading
            ? t("downloadPreparing")
            : error
              ? common("retry")
              : t("downloadStart")}
        </Button>
      </PopoverContent>
    </Popover>
  );
}
