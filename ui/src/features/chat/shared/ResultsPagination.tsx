"use client";

import { Button } from "@/components/ui/button";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useEffectEvent } from "react";
import { getPageNumbers } from "./genbase-pagination";

const defaultPageSize = 10;
const pageSizes: readonly number[] = [defaultPageSize, 50, 100];

interface ResultsPaginationProps {
  position: "top" | "bottom";
  currentPage: number;
  pageSize: number;
  total: number;
  hasNext: boolean;
  loading: boolean;
  onPageChange: (page: number, pageSize?: number) => void;
}

export function ResultsPagination({
  position,
  currentPage: resultPage,
  pageSize,
  total,
  hasNext,
  loading,
  onPageChange,
}: ResultsPaginationProps) {
  const t = useTranslations("Renderer");
  const common = useTranslations("Common");
  const supportedPageSize = pageSizes.includes(pageSize);
  const selectedPageSize = supportedPageSize ? pageSize : defaultPageSize;
  const currentPage = supportedPageSize ? resultPage : 1;
  const totalPages = Math.max(1, Math.ceil(total / selectedPageSize));
  const navigationDisabled = loading || !supportedPageSize;
  const reloadFirstPage = useEffectEvent(() => onPageChange(1, defaultPageSize));

  useEffect(() => {
    if (position !== "top" || supportedPageSize || total === 0) return;

    const timer = window.setTimeout(() => reloadFirstPage(), 0);
    return () => window.clearTimeout(timer);
  }, [position, supportedPageSize, total]);

  return (
    <div
      className="flex flex-wrap items-center justify-end gap-x-5 gap-y-3 text-sm"
      data-testid={`results-pagination-${position}`}
    >
      <span
        role={position === "top" ? "status" : undefined}
        className="text-muted-foreground"
      >
        {loading ? common("loading") : t("total", { count: total })}
      </span>
      <select
        aria-label={t("rowsPerPage")}
        disabled={loading}
        value={selectedPageSize}
        onChange={(event) => {
          const size = Number(event.target.value);
          if (pageSizes.includes(size)) onPageChange(1, size);
        }}
        className="h-9 rounded-md border bg-background px-2 text-sm"
      >
        {pageSizes.map((size) => (
          <option key={size} value={size}>
            {t("paginationPageSize", { size })}
          </option>
        ))}
      </select>
      <nav
        aria-label={t("page", { current: currentPage, total: totalPages })}
        className="flex flex-wrap items-center gap-1"
      >
        <Button
          variant="outline"
          size="icon"
          aria-label={t("previous")}
          className="size-9 border-0 shadow-none"
          disabled={navigationDisabled || currentPage <= 1}
          onClick={() => onPageChange(currentPage - 1)}
        >
          <ChevronLeft className="size-4" />
        </Button>
        {getPageNumbers(currentPage, totalPages).map((number, index) =>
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
              disabled={navigationDisabled}
              aria-label={t("page", { current: number, total: totalPages })}
              aria-current={number === currentPage ? "page" : undefined}
              onClick={() => {
                if (number !== currentPage) onPageChange(number);
              }}
              className={`h-9 min-w-9 px-2 font-semibold ${number === currentPage ? "text-blue-600 dark:text-blue-400" : "text-foreground"}`}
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
          disabled={navigationDisabled || !hasNext}
          onClick={() => onPageChange(currentPage + 1)}
        >
          <ChevronRight className="size-4" />
        </Button>
      </nav>
      <form
        className="flex items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (navigationDisabled) return;
          const target = Number(new FormData(event.currentTarget).get("page"));
          if (
            Number.isInteger(target) &&
            target >= 1 &&
            target <= totalPages &&
            target !== currentPage
          )
            onPageChange(target);
        }}
      >
        <span className="text-muted-foreground">{t("paginationGoTo")}</span>
        <input
          key={`${currentPage}-${pageSize}`}
          name="page"
          type="number"
          min={1}
          max={totalPages}
          defaultValue={currentPage}
          disabled={navigationDisabled}
          aria-label={t("page", { current: currentPage, total: totalPages })}
          className="h-9 w-20 rounded-md border bg-background px-2 text-sm"
        />
        <span className="text-muted-foreground">{t("paginationPageUnit")}</span>
      </form>
    </div>
  );
}
