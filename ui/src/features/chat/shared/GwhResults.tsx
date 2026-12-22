"use client";

import { useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { useParams, usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { getClientApi } from "@/lib/api/client";
import { Button } from "@/components/ui/button";
import { isAxiosError } from "axios";
import { ResultsPagination } from "./ResultsPagination";
import { GwhDownloadMarkdown } from "./GwhDownloadMarkdown";
import { Checkbox } from "@/components/ui/checkbox";
import { ArchiveDownloadButton } from "./ArchiveDownloadButton";
import { DownloadScriptDialog } from "./DownloadScriptDialog";
import { buildGwhScript } from "./gwh-script";

const GwhPageCharts = dynamic(() =>
  import("./GwhPageCharts").then((module) => module.GwhPageCharts),
);

export interface GwhPage {
  totalHits: number;
  page: number;
  length: number;
  data: { title: string; attrs: Record<string, string> }[];
}
export interface GwhDisplay {
  type: "gwh-search";
  title: string;
  result: GwhPage;
  query: Record<string, unknown>;
}
const fields = [
  "organism",
  "bioproject",
  "biosample",
  "accession",
  "genome_representation",
  "assembly_level",
  "release_date",
  "download",
  "view",
];

function markdownValue(value: string): string {
  const document = new DOMParser().parseFromString(value, "text/html");
  const links = Array.from(document.querySelectorAll("a"));
  const text = (value: string) =>
    value.replace(/[\\`*_[\]<>|]/g, "\\$&").replace(/[\r\n]+/g, " ");
  if (!links.length) return text(document.body.textContent || "-");
  return links
    .map((link) => {
      const href = link.getAttribute("href") || "";
      try {
        const url = new URL(href);
        if (!["https:", "http:", "ftp:"].includes(url.protocol))
          return text(link.textContent || "-");
        return (
          "[" +
          text(link.textContent || href) +
          "](" +
          href
            .replace(/ /g, "%20")
            .replace(/\(/g, "%28")
            .replace(/\)/g, "%29") +
          ")"
        );
      } catch {
        return text(link.textContent || "-");
      }
    })
    .join(" ");
}

export function GwhResults({ content }: { content: GwhDisplay }) {
  const { slug } = useParams<{ slug: string }>();
  const pathname = usePathname();
  const t = useTranslations("Renderer");
  const common = useTranslations("Common");
  const queryConditions = Object.entries(content.query)
    .filter(
      ([key, value]) =>
        !["page", "length", "sort_by", "sort_order"].includes(key) &&
        value !== null &&
        value !== undefined &&
        value !== "",
    )
    .map(([key, value]) => `${key}=${String(value)}`)
    .join("; ");
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const [page, setPage] = useState(content.result);
  const [selected, setSelected] = useState(
    new Map<string, { title: string; download: string }>(),
  );
  const recordKey = (item: GwhPage["data"][number]) =>
    `${item.attrs.accession || ""}\n${item.title}`;
  const allSelected =
    page.data.length > 0 &&
    page.data.every((item) => selected.has(recordKey(item)));
  function selectRecord(item: GwhPage["data"][number], checked: boolean) {
    setSelected((previous) => {
      const next = new Map(previous);
      if (checked)
        next.set(recordKey(item), {
          title: item.title,
          download: item.attrs.download || "",
        });
      else next.delete(recordKey(item));
      return next;
    });
  }
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pending = useRef<AbortController | null>(null);
  const lastRequest = useRef({ page: page.page, length: page.length });
  useEffect(() => () => pending.current?.abort(), []);
  async function loadPage(nextPage: number, pageSize = page.length) {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    lastRequest.current = { page: nextPage, length: pageSize };
    setLoading(true);
    setError(null);
    try {
      const response = await getClientApi().http.post<GwhPage>(
        `/${encodeURIComponent(slug)}/gwh/query`,
        { ...content.query, page: nextPage, length: pageSize },
        {
          signal: controller.signal,
          headers: pathname.includes("/guest/")
            ? { Authorization: undefined }
            : undefined,
        },
      );
      if (!controller.signal.aborted) setPage(response.data);
    } catch (cause) {
      if (!controller.signal.aborted) {
        const status = isAxiosError(cause) ? cause.response?.status : undefined;
        setError(
          status === 404
            ? t("queryRouteUnavailable")
            : `${t("queryFailed")}${status ? ` (${status})` : ""}`,
        );
      }
    } finally {
      if (pending.current === controller) {
        pending.current = null;
        if (!controller.signal.aborted) setLoading(false);
      }
    }
  }
  const pagination = {
    currentPage: page.page,
    pageSize: page.length,
    total: page.totalHits,
    hasNext: page.page * page.length < page.totalHits,
    loading,
    onPageChange: loadPage,
  };
  const headings = [
    "Assembly",
    "Organism",
    "BioProject",
    "BioSample",
    "Accession",
    "Genome representation",
    "Assembly level",
    "Release Date",
    "Download",
    "View",
  ];
  return (
    <div
      data-gwh-results
      className="w-full min-w-0 max-w-full space-y-3"
      style={{ contain: "inline-size" }}
      aria-busy={loading}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">{content.title || "GWH"}</h3>
        <div className="flex flex-wrap items-center gap-3">
          <DownloadScriptDialog
            filenamePrefix="gwh"
            descriptionKey="gwhScriptDescription"
            curlHelpKey="gwhScriptCurlHelp"
            buildScript={(language) => buildGwhScript(content.query, language)}
          />
          {selected.size > 0 && (
            <>
              <span className="text-sm text-muted-foreground">
                {t("downloadSelected", { count: selected.size })}
              </span>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setSelected(new Map())}
              >
                {t("downloadClear")}
              </Button>
            </>
          )}
          <ArchiveDownloadButton
            endpoint="gwh/download"
            payload={{ assemblies: Array.from(selected.values()) }}
            count={selected.size}
            filename="gwh.zip"
          />
        </div>
      </div>
      <p className="text-sm text-muted-foreground">
        <span className="font-medium">{t("queryConditions")}: </span>
        <code className="break-all">{queryConditions || "—"}</code>
      </p>
      {page.data.length > 0 && <GwhPageCharts rows={page.data} />}
      <ResultsPagination position="top" {...pagination} />
      {page.data.length ? (
        <div
          data-gwh-table-scroll
          className="max-w-full overflow-x-auto rounded-md border"
          tabIndex={0}
        >
          <table className="w-max min-w-full border-collapse text-left text-sm">
            <thead>
              <tr>
                <th className="w-10 px-3 py-3">
                  <Checkbox
                    aria-label={t("downloadSelectPage")}
                    checked={
                      allSelected
                        ? true
                        : page.data.some((item) =>
                              selected.has(recordKey(item)),
                            )
                          ? "indeterminate"
                          : false
                    }
                    disabled={loading}
                    onCheckedChange={(checked) =>
                      page.data.forEach((item) =>
                        selectRecord(item, checked === true),
                      )
                    }
                  />
                </th>
                {headings.map((heading) => (
                  <th
                    key={heading}
                    className="whitespace-nowrap px-4 py-3 font-semibold"
                  >
                    {heading}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {(mounted ? page.data : []).map((item) => (
                <tr key={recordKey(item)} className="border-t odd:bg-muted/40">
                  <td className="px-3 py-3">
                    <Checkbox
                      aria-label={t("downloadSelectRecord", {
                        accession: item.title,
                      })}
                      checked={selected.has(recordKey(item))}
                      disabled={loading}
                      onCheckedChange={(checked) =>
                        selectRecord(item, checked === true)
                      }
                    />
                  </td>
                  {[
                    item.title,
                    ...fields.map((key) => item.attrs[key] || "-"),
                  ].map((value, index) => (
                    <td
                      key={headings[index]}
                      className="px-4 py-3 align-top"
                      style={{
                        minWidth: index === 1 ? 240 : index === 0 ? 220 : 140,
                      }}
                    >
                      <div
                        className={
                          headings[index] === "Download"
                            ? undefined
                            : "min-w-0 whitespace-normal [overflow-wrap:anywhere] [&_a]:!whitespace-normal [&_a]:![overflow-wrap:anywhere]"
                        }
                        style={{
                          width:
                            headings[index] === "Download"
                              ? "max-content"
                              : index === 0
                                ? 260
                                : index === 1
                                  ? 280
                                  : 180,
                        }}
                      >
                        <GwhDownloadMarkdown
                          content={markdownValue(value)}
                          inline={headings[index] === "Download"}
                        />
                      </div>
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p>{common("noResults")}</p>
      )}
      {error && (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-2 text-sm text-destructive"
        >
          <span>{error}</span>
          <Button
            variant="link"
            size="sm"
            disabled={loading}
            onClick={() =>
              void loadPage(
                lastRequest.current.page,
                lastRequest.current.length,
              )
            }
          >
            {common("retry")}
          </Button>
        </div>
      )}
      <ResultsPagination position="bottom" {...pagination} />
    </div>
  );
}
