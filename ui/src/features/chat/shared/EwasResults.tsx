"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { useParams, usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { getClientApi } from "@/lib/api/client";

interface EwasPage {
  total: number;
  page: number;
  pageSize: number;
  offset: number;
  rows: Record<string, unknown>[];
}

export interface EwasDisplay {
  type: "ewas-search";
  title: string;
  tool: string;
  query: Record<string, unknown>;
  result: EwasPage;
}

function pageNumbers(page: number, last: number) {
  if (last <= 8) return Array.from({ length: last }, (_, i) => i + 1);
  if (page <= 4) return [1, 2, 3, 4, 5, 6, 0, last];
  if (page >= last - 3)
    return [1, 0, last - 5, last - 4, last - 3, last - 2, last - 1, last];
  return [1, 0, page - 2, page - 1, page, page + 1, page + 2, 0, last];
}

function FieldValue({ value }: { value: unknown }) {
  if (value === null || value === undefined || value === "") return <>—</>;
  const text =
    typeof value === "object" ? JSON.stringify(value) : String(value);
  if (text.length <= 36 && !text.includes("\n")) return <>{text}</>;
  return (
    <details className="w-72">
      <summary className="cursor-pointer overflow-hidden text-ellipsis whitespace-nowrap text-blue-600 dark:text-blue-400">
        {text}
      </summary>
      <div className="mt-2 max-h-52 overflow-auto whitespace-pre-wrap">
        {text}
      </div>
    </details>
  );
}

const priority = [
  "trait",
  "probeId",
  "geneSymbol",
  "title",
  "reportedTrait",
  "exposure",
  "outcome",
  "sample id",
  "project id",
  "gene",
  "mr",
  "beta",
  "p",
  "pmid",
];

export function EwasResults({ content }: { content: EwasDisplay }) {
  const { slug } = useParams<{ slug: string }>();
  const guest = usePathname().includes("/guest/");
  const t = useTranslations("Renderer");
  const common = useTranslations("Common");
  const { tool, query, result } = content;
  const [data, setData] = useState(result);
  // The model may have requested fewer rows or an offset inside a UI page.
  const partial =
    result.offset % result.pageSize !== 0 ||
    result.rows.length <
      Math.min(result.pageSize, result.total - result.offset);
  const [target, setTarget] = useState<number | null>(
    partial ? result.page : null,
  );
  const [failed, setFailed] = useState<number | null>(null);
  const loading = target !== null;
  const last = Math.max(1, Math.ceil(data.total / data.pageSize));
  const columns = [...new Set(data.rows.flatMap((row) => Object.keys(row)))];
  const ordered = [
    ...priority.filter((key) => columns.includes(key)),
    ...columns.filter((key) => !priority.includes(key)),
  ];

  useEffect(() => {
    if (target === null) return;
    const controller = new AbortController();
    getClientApi()
      .http.post<EwasPage>(
        `/${encodeURIComponent(slug)}/ewas/query`,
        { tool, query, page: target },
        {
          signal: controller.signal,
          headers: guest ? { Authorization: undefined } : undefined,
        },
      )
      .then(({ data: next }) => {
        if (!controller.signal.aborted) setData(next);
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(target);
      })
      .finally(() => {
        if (!controller.signal.aborted) setTarget(null);
      });
    return () => controller.abort();
  }, [target, slug, guest, tool, query]);

  function go(page: number) {
    setFailed(null);
    if (!partial && page === result.page) {
      setData(result);
      return;
    }
    setTarget(page);
  }

  const button =
    "inline-flex h-9 min-w-8 items-center justify-center rounded-md px-1.5 text-sm font-semibold hover:bg-muted focus-visible:outline-2 focus-visible:outline-blue-500 disabled:pointer-events-none disabled:text-muted-foreground/40 sm:min-w-9";
  return (
    <section
      className="my-4 min-w-0 max-w-full overflow-hidden rounded-xl border bg-card text-card-foreground"
      aria-busy={loading}
    >
      <header className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
        <h3 className="text-sm font-semibold">{content.title}</h3>
        <span role="status" className="text-xs text-muted-foreground">
          {loading ? common("loading") : t("total", { count: data.total })}
        </span>
      </header>
      {data.rows.length ? (
        <div key={data.page} className="max-h-[30rem] overflow-auto border-y">
          <table
            className="w-full border-separate border-spacing-0 text-start text-sm"
            aria-label={content.title}
          >
            <thead className="sticky top-0 z-10 bg-muted">
              <tr>
                {["#", ...ordered].map((key) => (
                  <th
                    key={key}
                    scope="col"
                    className="whitespace-nowrap px-4 py-2.5 text-start font-medium"
                  >
                    {key}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.rows.map((row, index) => (
                <tr
                  key={data.offset + index}
                  className="group hover:bg-muted/40"
                >
                  <td className="border-b px-4 py-2.5 align-top text-muted-foreground group-last:border-0">
                    {data.offset + index + 1}
                  </td>
                  {ordered.map((key) => (
                    <td
                      key={key}
                      className="max-w-80 border-b px-4 py-2.5 align-top group-last:border-0"
                    >
                      <div className="w-max max-w-72 whitespace-pre-wrap [overflow-wrap:anywhere]">
                        <FieldValue value={row[key]} />
                      </div>
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="p-4 text-sm text-muted-foreground">{t("noData")}</p>
      )}
      {failed !== null && (
        <p role="alert" className="px-4 py-2 text-sm text-destructive">
          {t("queryFailed")}{" "}
          <button
            type="button"
            className="underline"
            onClick={() => go(failed)}
          >
            {common("retry")}
          </button>
        </p>
      )}
      {last > 1 && (
        <nav
          aria-label={t("page", { current: data.page, total: last })}
          className="flex flex-wrap items-center justify-center gap-0.5 px-1 py-2 sm:gap-1"
        >
          <button
            type="button"
            className={button}
            aria-label={t("previous")}
            disabled={loading || data.page <= 1}
            onClick={() => go(data.page - 1)}
          >
            <ChevronLeft className="size-4 rtl:rotate-180" />
          </button>
          {pageNumbers(data.page, last).map((n, i) =>
            n === 0 ? (
              <span key={`gap-${i}`} aria-hidden className="px-1 font-semibold">
                …
              </span>
            ) : (
              <button
                key={n}
                type="button"
                className={`${button} aria-[current=page]:text-blue-500`}
                aria-current={n === data.page ? "page" : undefined}
                disabled={loading}
                onClick={() => n !== data.page && go(n)}
              >
                {n}
              </button>
            ),
          )}
          <button
            type="button"
            className={button}
            aria-label={t("next")}
            disabled={loading || data.page >= last}
            onClick={() => go(data.page + 1)}
          >
            <ChevronRight className="size-4 rtl:rotate-180" />
          </button>
        </nav>
      )}
    </section>
  );
}
