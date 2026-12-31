"use client";

import { PieChart } from "echarts/charts";
import { TooltipComponent } from "echarts/components";
import {
  init,
  use as registerChartModules,
  type EChartsType,
} from "echarts/core";
import { CanvasRenderer } from "echarts/renderers";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useMemo, useRef } from "react";
import type { GwhPage } from "./GwhResults";

registerChartModules([CanvasRenderer, PieChart, TooltipComponent]);

const columns = [
  { key: "genome_representation", title: "Genome representation" },
  { key: "assembly_level", title: "Assembly level" },
] as const;

const colors = ["#2563eb", "#0f8b80", "#a855d3", "#d17b13", "#d24373"];

interface Slice {
  name: string;
  value: number;
  itemStyle: { color: string };
}

function DistributionPie({
  title,
  slices,
  total,
}: {
  title: string;
  slices: Slice[];
  total: number;
}) {
  const container = useRef<HTMLDivElement>(null);
  const locale = useLocale();
  const percentage = new Intl.NumberFormat(locale, {
    style: "percent",
    maximumFractionDigits: 1,
  });

  useEffect(() => {
    const element = container.current;
    if (!element || typeof ResizeObserver === "undefined") return;

    let chart: EChartsType | undefined;
    const observer = new ResizeObserver(([entry]) => {
      if (!entry.contentRect.width || !entry.contentRect.height) return;
      if (chart) {
        chart.resize();
        return;
      }
      chart = init(element);
      chart.setOption({
        animation: false,
        tooltip: {
          trigger: "item",
          renderMode: "richText",
          formatter: "{b}: {c} ({d}%)",
        },
        series: [
          { type: "pie", radius: "85%", label: { show: false }, data: slices },
        ],
      });
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
      chart?.dispose();
    };
  }, [slices]);

  return (
    <figure className="min-w-0 rounded-md border bg-card p-3">
      <figcaption className="text-sm font-semibold">{title}</figcaption>
      <div ref={container} className="h-40 w-full" aria-hidden="true" />
      <ul className="space-y-1 text-xs">
        {slices.map(({ name, value, itemStyle }) => (
          <li key={name} className="flex items-baseline gap-2">
            <span
              className="size-2 shrink-0 rounded-full"
              style={{ backgroundColor: itemStyle.color }}
              aria-hidden="true"
            />
            <span className="min-w-0 wrap-break-word">{name}</span>
            <span className="ml-auto shrink-0 tabular-nums text-muted-foreground">
              {value} · {percentage.format(value / total)}
            </span>
          </li>
        ))}
      </ul>
    </figure>
  );
}

export function GwhPageCharts({ rows }: { rows: GwhPage["data"] }) {
  const t = useTranslations("Renderer");
  const distributions = useMemo(
    () =>
      columns.map(({ key, title }) => {
        const counts = new Map<string, number>();
        for (const { attrs } of rows) {
          const value = attrs[key]?.trim() || "-";
          counts.set(value, (counts.get(value) ?? 0) + 1);
        }
        const slices = [...counts.entries()]
          .sort(
            ([nameA, countA], [nameB, countB]) =>
              countB - countA || nameA.localeCompare(nameB),
          )
          .map(([name, value], index) => ({
            name,
            value,
            itemStyle: { color: colors[index % colors.length] },
          }));
        return { title, slices };
      }),
    [rows],
  );

  return (
    <div className="space-y-2">
      <h4 className="text-sm font-medium">{t("gwhCurrentPageDistribution")}</h4>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,17rem),1fr))] gap-3">
        {distributions.map(({ title, slices }) => (
          <DistributionPie
            key={title}
            title={title}
            slices={slices}
            total={rows.length}
          />
        ))}
      </div>
    </div>
  );
}
