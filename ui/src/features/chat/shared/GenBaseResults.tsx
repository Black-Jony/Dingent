"use client";

import { useEffect, useRef, useState } from "react";
import { useParams, usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { getClientApi } from "@/lib/api/client";
import { Button } from "@/components/ui/button";
import { isAxiosError } from "axios";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { getPageNumbers } from "./genbase-pagination";
import { GenBaseDownload } from "./GenBaseDownload";
import { GenBaseScriptDialog } from "./GenBaseScriptDialog";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

export interface GenBasePage {
  source: "GenBase";
  term: string;
  filters?: Partial<
    Record<
      | "speciesName"
      | "dataSource"
      | "moleculeTypeName"
      | "seqLength1"
      | "seqLength2"
      | "updateDate1"
      | "updateDate2",
      string | number
    >
  >;
  data_type: "Nucleotide" | "Protein";
  page: number;
  page_size: number;
  total: number;
  has_next: boolean;
  items: Record<string, unknown>[];
}

export interface GenBaseDisplay {
  type: "genbase-search";
  title: string;
  result: GenBasePage;
  sort_rule: "asc" | "desc";
}

const columns = [
  "accession",
  "organism",
  "geolocation",
  "isolate",
  "host",
  "length",
  "moltype",
  "dataSource",
  "collectionDate",
];

export function GenBaseResults({ content }: { content: GenBaseDisplay }) {
  const { slug } = useParams<{ slug: string }>();
  const pathname = usePathname();
  const t = useTranslations("Renderer");
  const common = useTranslations("Common");
  const queryDescription = [
    content.result.term,
    ...Object.entries(content.result.filters ?? {}).map(
      ([key, value]) => `${key}=${value}`,
    ),
  ]
    .filter(Boolean)
    .join("; ");
  const [page, setPage] = useState(content.result);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const pending = useRef<AbortController | null>(null);
  const lastRequest = useRef({ page: page.page, length: page.page_size });
  useEffect(() => () => pending.current?.abort(), []);

  async function loadPage(nextPage: number, pageSize = page.page_size) {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    lastRequest.current = { page: nextPage, length: pageSize };
    setLoading(true);
    setError(null);
    try {
      const response = await getClientApi().http.post<GenBasePage>(
        `/${encodeURIComponent(slug)}/genbase/query`,
        {
          term: content.result.term,
          ...(content.result.filters
            ? { filters: content.result.filters }
            : {}),
          data_type: content.result.data_type,
          sort_rule: content.sort_rule,
          page: nextPage,
          length: pageSize,
        },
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

  const totalPages = Math.max(1, Math.ceil(page.total / page.page_size));
  const currentFiles = Array.from(
    new Set(
      page.items.flatMap((item) =>
        typeof item.fileloc === "string" && item.fileloc.trim()
          ? [item.fileloc]
          : [],
      ),
    ),
  );
  const selectedOnPage = currentFiles.filter((fileloc) =>
    selected.has(fileloc),
  ).length;
  if (page.total === 0) {
    return (
      <div className="min-w-0 space-y-2" data-genbase-empty>
        <h3 className="font-semibold">{content.title}</h3>
        <p className="text-sm text-muted-foreground">{t("queryNoMatches")}</p>
        <p className="text-sm">
          <span className="font-medium">{t("queryConditions")}: </span>
          <code className="break-all">{queryDescription}</code>
        </p>
      </div>
    );
  }
  return (
    <div className="min-w-0 space-y-3" aria-busy={loading} data-genbase-results>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">{content.title}</h3>
        <div className="flex flex-wrap items-center gap-3">
          <GenBaseScriptDialog content={content} />
          {selected.size > 0 && (
            <>
              <span className="text-sm text-muted-foreground">
                {t("downloadSelected", { count: selected.size })}
              </span>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setSelected(new Set())}
              >
                {t("downloadClear")}
              </Button>
            </>
          )}
          <GenBaseDownload
            filelocs={Array.from(selected)}
            dataType={content.result.data_type}
          />
        </div>
      </div>
      <p className="text-sm text-muted-foreground">
        <span className="font-medium">{t("queryConditions")}: </span>
        <code className="break-all">{queryDescription}</code>
      </p>
      <div className="rounded-md border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-10">
                <Checkbox
                  aria-label={t("downloadSelectPage")}
                  disabled={loading || !currentFiles.length}
                  checked={
                    selectedOnPage === 0
                      ? false
                      : selectedOnPage === currentFiles.length
                        ? true
                        : "indeterminate"
                  }
                  onCheckedChange={(checked) =>
                    setSelected((previous) => {
                      const next = new Set(previous);
                      for (const fileloc of currentFiles) {
                        if (checked) next.add(fileloc);
                        else next.delete(fileloc);
                      }
                      return next;
                    })
                  }
                />
              </TableHead>
              {columns.map((column) => (
                <TableHead key={column}>{column}</TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {page.items.map((item, index) => (
              <TableRow key={`${String(item.accession)}-${index}`}>
                <TableCell>
                  <Checkbox
                    aria-label={t("downloadSelectRecord", {
                      accession: String(item.accession ?? index + 1),
                    })}
                    disabled={
                      loading ||
                      typeof item.fileloc !== "string" ||
                      !item.fileloc.trim()
                    }
                    checked={
                      typeof item.fileloc === "string" &&
                      selected.has(item.fileloc)
                    }
                    onCheckedChange={(checked) =>
                      setSelected((previous) => {
                        const next = new Set(previous);
                        if (typeof item.fileloc === "string") {
                          if (checked) next.add(item.fileloc);
                          else next.delete(item.fileloc);
                        }
                        return next;
                      })
                    }
                  />
                </TableCell>
                {columns.map((column) => (
                  <TableCell key={column}>
                    {String(item[column] ?? "—")}
                  </TableCell>
                ))}
              </TableRow>
            ))}
            {!page.items.length && (
              <TableRow>
                <TableCell colSpan={columns.length + 1}>
                  {common("noResults")}
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </div>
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
      <div
        className="flex flex-wrap items-center justify-end gap-x-5 gap-y-3 text-sm"
        data-genbase-pagination
      >
        <span
          role="status"
          aria-live="polite"
          className="text-muted-foreground"
        >
          {loading ? common("loading") : t("total", { count: page.total })}
        </span>
        <select
          aria-label={t("rowsPerPage")}
          disabled={loading}
          value={page.page_size}
          onChange={(event) => void loadPage(1, Number(event.target.value))}
          className="h-9 rounded-md border bg-background px-2 text-sm"
        >
          {Array.from(new Set([10, 20, 50, 100, page.page_size]))
            .sort((a, b) => a - b)
            .map((size) => (
              <option key={size} value={size}>
                {t("paginationPageSize", { size })}
              </option>
            ))}
        </select>
        <nav
          aria-label={t("page", { current: page.page, total: totalPages })}
          className="flex flex-wrap items-center gap-1"
        >
          <Button
            variant="outline"
            size="icon"
            aria-label={t("previous")}
            className="size-9 border-0 shadow-none"
            disabled={loading || page.page <= 1}
            onClick={() => void loadPage(page.page - 1)}
          >
            <ChevronLeft className="size-4" />
          </Button>
          {getPageNumbers(page.page, totalPages).map((number, index) =>
            number === "ellipsis" ? (
              <span
                key={`ellipsis-${index}`}
                aria-hidden="true"
                className="px-1 text-muted-foreground"
              >
                …
              </span>
            ) : (
              <Button
                key={number}
                variant="ghost"
                size="sm"
                disabled={loading}
                aria-label={t("page", { current: number, total: totalPages })}
                aria-current={number === page.page ? "page" : undefined}
                onClick={() => {
                  if (number !== page.page) void loadPage(number);
                }}
                className={`h-9 min-w-9 px-2 font-semibold ${number === page.page ? "text-blue-600 dark:text-blue-400" : "text-foreground"}`}
              >
                {number}
              </Button>
            ),
          )}
          <Button
            variant="outline"
            size="icon"
            aria-label={t("next")}
            className="size-9 border-0 shadow-none"
            disabled={loading || !page.has_next}
            onClick={() => void loadPage(page.page + 1)}
          >
            <ChevronRight className="size-4" />
          </Button>
        </nav>
        <form
          className="flex items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            const target = Number(
              new FormData(event.currentTarget).get("page"),
            );
            if (
              Number.isInteger(target) &&
              target >= 1 &&
              target <= totalPages &&
              target !== page.page
            )
              void loadPage(target);
          }}
        >
          <span className="text-muted-foreground">{t("paginationGoTo")}</span>
          <input
            key={`${page.page}-${page.page_size}`}
            name="page"
            type="number"
            min={1}
            max={totalPages}
            defaultValue={page.page}
            disabled={loading}
            aria-label={t("page", { current: page.page, total: totalPages })}
            className="h-9 w-20 rounded-md border bg-background px-2 text-sm"
          />
          <span className="text-muted-foreground">
            {t("paginationPageUnit")}
          </span>
        </form>
      </div>
    </div>
  );
}
