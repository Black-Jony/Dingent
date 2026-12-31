"use client";

import { ChevronDown, Timer } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useMemo, useState } from "react";

export interface ResponseTiming {
  start: number;
  end?: number;
  runStart?: number;
  firstText?: number;
  tools?: { name: string; duration: number }[];
}

export function ResponseTime({ timing }: { timing: ResponseTiming }) {
  const t = useTranslations("Chat");
  const locale = useLocale();
  const format = useMemo(
    () =>
      new Intl.NumberFormat(locale, {
        style: "unit",
        unit: "second",
        minimumFractionDigits: 1,
        maximumFractionDigits: 1,
      }),
    [locale],
  );
  const { start, end, runStart, firstText, tools = [] } = timing;
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    if (end !== undefined) return;
    const tick = () => setElapsed(performance.now() - start);
    const timer = window.setInterval(tick, 100);
    return () => window.clearInterval(timer);
  }, [start, end]);
  const seconds = (ms: number) => format.format(ms / 1000);
  const icon = <Timer aria-hidden className="size-3.5" />;
  const style =
    "flex items-center gap-1.5 text-xs tabular-nums text-muted-foreground";
  if (end === undefined) {
    return (
      <div className={style} role="timer">
        {icon}
        {t("thinking.elapsed")} {seconds(elapsed)}
      </div>
    );
  }
  const label = (
    <>
      {icon}
      {t("thinking.duration")} {seconds(end - start)}
    </>
  );
  if (runStart === undefined && firstText === undefined && !tools.length)
    return <div className={style}>{label}</div>;
  return (
    <details className="group/timing w-fit max-w-full">
      <summary
        className={`${style} cursor-pointer list-none hover:text-foreground`}
      >
        {label}
        <ChevronDown
          aria-hidden
          className="size-3 transition-transform group-open/timing:rotate-180"
        />
      </summary>
      <dl className="mt-2 grid grid-cols-[minmax(0,1fr)_auto] gap-x-5 gap-y-1 rounded-lg bg-muted/50 px-3 py-2 text-xs tabular-nums text-muted-foreground">
        {runStart !== undefined && (
          <>
            <dt>{t("thinking.startup")}</dt>
            <dd>{seconds(runStart - start)}</dd>
          </>
        )}
        {firstText !== undefined && (
          <>
            <dt>{t("thinking.firstText")}</dt>
            <dd>{seconds(firstText - start)}</dd>
          </>
        )}
        {tools.map(({ name, duration }, index) => (
          <div className="contents" key={index}>
            <dt className="break-words">
              {t("thinking.toolTimes")} · {name}
            </dt>
            <dd>{seconds(duration)}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}
