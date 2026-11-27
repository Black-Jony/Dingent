"use client";

import { useEffect, useRef, useState } from "react";
import { useParams, usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { getClientApi } from "@/lib/api/client";

export function ArchiveDownloadButton({
  endpoint,
  payload,
  count,
  filename,
}: {
  endpoint: string;
  payload: unknown;
  count: number;
  filename: string;
}) {
  const { slug } = useParams<{ slug: string }>();
  const pathname = usePathname();
  const t = useTranslations("Renderer");
  const pending = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [hint, setHint] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => () => pending.current?.abort(), []);
  async function download() {
    if (!count) {
      setHint(true);
      return;
    }
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setFailed(false);
    try {
      const http = getClientApi().http;
      const options = {
        responseType: "blob" as const,
        timeout: 0,
        signal: controller.signal,
        headers: pathname.includes("/guest/")
          ? { Authorization: undefined }
          : undefined,
      };
      let response = await http.post<Blob>(
        `/${encodeURIComponent(slug)}/${endpoint}`,
        payload,
        options,
      );
      if (response.status === 202) {
        const { job_id: jobId } = JSON.parse(await response.data.text()) as {
          job_id: string;
        };
        const jobPath = `/${encodeURIComponent(slug)}/${endpoint}/${encodeURIComponent(jobId)}`;
        while (!controller.signal.aborted) {
          const status = await http.get<{ status: string }>(jobPath, {
            signal: controller.signal,
            headers: options.headers,
          });
          if (status.data.status === "failed")
            throw new Error("Archive preparation failed");
          if (status.data.status === "ready") {
            response = await http.get<Blob>(`${jobPath}/file`, options);
            break;
          }
          await new Promise<void>((resolve) => {
            const finish = () => {
              window.clearTimeout(timer);
              controller.signal.removeEventListener("abort", finish);
              resolve();
            };
            const timer = window.setTimeout(finish, 1000);
            controller.signal.addEventListener("abort", finish, { once: true });
          });
        }
      }
      if (controller.signal.aborted) return;
      const url = URL.createObjectURL(response.data);
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch {
      if (!controller.signal.aborted) setFailed(true);
    } finally {
      pending.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  return (
    <>
      {!count && hint && (
        <span role="status" className="text-sm text-muted-foreground">
          {t("downloadSelectFirst")}
        </span>
      )}
      {failed && (
        <span role="alert" className="text-sm text-destructive">
          {t("downloadFailed")}
        </span>
      )}
      <Button
        variant="outline"
        size="sm"
        disabled={busy}
        aria-disabled={!count || busy}
        className={!count ? "opacity-50" : undefined}
        onClick={() => void download()}
      >
        <Download className="size-4" />
        {busy ? t("downloadPreparing") : t("downloadFiles")}
      </Button>
    </>
  );
}
