"use client";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useParams, usePathname } from "next/navigation";
import { getClientApi } from "@/lib/api/client";
import { useAnalysisWorkspace } from "./AnalysisWorkspace";
import {
  diseases,
  profilePlot,
  singleProbe,
  type Kind,
} from "./probe-profiles";

const titles = {
  baseline: "Baseline Profiles",
  disease: "Methylation Profile in Diseases",
  survival: "Survival Curves",
};

function Chart({
  kind,
  probe,
  code,
  caption,
}: {
  kind: Kind;
  probe: string;
  code: string;
  caption?: string;
}) {
  const { slug } = useParams<{ slug: string }>();
  const guest = usePathname().includes("/guest/");
  const ref = useRef<HTMLDivElement>(null);
  const unavailable = kind === "survival" && code.startsWith("d");
  const [status, setStatus] = useState(
    unavailable ? "Survival plot not available for this disease." : "Loading…",
  );
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (unavailable) return;
    const controller = new AbortController();
    const { signal } = controller;
    let dispose: (() => void) | undefined;
    async function load() {
      const [{ data }, module] = await Promise.all([
        getClientApi().http.post<{ data: unknown }>(
          "/" + encodeURIComponent(slug) + "/ewas/probe-profile",
          { probe, kind, code },
          { signal, headers: guest ? { Authorization: undefined } : undefined },
        ),
        import("plotly.js-dist-min"),
      ]);
      if (signal.aborted) return;
      const plot = profilePlot(kind, data.data);
      if (!plot) {
        setStatus("No data available.");
        return;
      }
      const plotly = module.default;
      const observer = new ResizeObserver(() => {
        if (el.clientWidth && !signal.aborted) void plotly.Plots.resize(el);
      });
      dispose = () => {
        observer.disconnect();
        plotly.purge(el);
      };
      await plotly.newPlot(
        el,
        plot.traces,
        {
          autosize: true,
          font: { family: "Arial, sans-serif", size: 12, color: "#475569" },
          ...plot.layout,
        },
        {
          displaylogo: false,
          displayModeBar: kind === "disease",
          responsive: true,
          scrollZoom: false,
          modeBarButtonsToRemove: [
            "zoom2d",
            "zoomIn2d",
            "zoomOut2d",
            "autoScale2d",
          ],
          toImageButtonOptions: { filename: probe + "-" + kind + "-" + code },
        },
      );
      if (signal.aborted) return;
      observer.observe(el);
      setStatus("");
    }
    void load().catch(() => {
      if (!signal.aborted) setStatus("Unable to load chart.");
    });
    return () => {
      controller.abort();
      dispose?.();
    };
  }, [probe, kind, code, slug, guest, retry, unavailable]);
  return (
    <details
      open
      className="min-w-0 overflow-hidden rounded-lg border bg-white text-slate-700"
    >
      <summary className="cursor-pointer bg-[#eef2ff] px-3 py-2 text-sm font-semibold text-blue-700">
        {titles[kind]}
      </summary>
      {caption && (
        <div className="px-3 pt-3 text-center text-sm font-medium">
          {caption}
        </div>
      )}
      <div className="relative">
        <div
          ref={ref}
          className="w-full"
          style={{
            height:
              status && status !== "Loading…"
                ? 110
                : kind === "baseline"
                  ? 295
                  : 390,
          }}
        />
        {status && (
          <div
            role="status"
            className="absolute inset-0 flex items-center justify-center gap-2 bg-white px-3 text-sm"
          >
            {status}
            {status.startsWith("Unable") && (
              <button
                type="button"
                className="text-blue-700 underline"
                onClick={() => {
                  setStatus("Loading…");
                  setRetry((n) => n + 1);
                }}
              >
                Retry
              </button>
            )}
          </div>
        )}
      </div>
    </details>
  );
}

export function ProbeProfiles({ probe }: { probe: string }) {
  const [code, setCode] = useState("c1");
  const caption = diseases.find(([id]) => id === code)?.[1];
  return (
    <section
      className="my-3 grid min-w-0 gap-3"
      aria-label={probe + " profiles"}
    >
      <a
        className="text-sm font-semibold text-blue-600 hover:underline"
        target="_blank"
        rel="noreferrer"
        href={
          "https://ngdc.cncb.ac.cn/ewas/search?item=" +
          probe +
          "&term=Probe%20Id"
        }
      >
        {probe} · EWAS Open Platform ↗
      </a>
      <Chart probe={probe} kind="baseline" code="c1" />
      <label className="grid min-w-0 gap-1 text-sm font-medium">
        Cancer / disease filter
        <select
          className="w-full min-w-0 rounded-md border bg-background px-2 py-2 font-normal"
          value={code}
          onChange={(e) => setCode(e.target.value)}
        >
          {diseases.map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      </label>
      <div className="grid min-w-0 gap-3 [grid-template-columns:repeat(auto-fit,minmax(min(100%,430px),1fr))]">
        <Chart
          key={"d" + code}
          probe={probe}
          code={code}
          kind="disease"
          caption={caption}
        />
        <Chart
          key={"s" + code}
          probe={probe}
          code={code}
          kind="survival"
          caption={caption}
        />
      </div>
    </section>
  );
}

export function ProbeProfileTrigger({
  message,
}: {
  message?: { id: string; content?: unknown };
}) {
  const { artifact, openArtifact, closeArtifact, portalTarget } =
    useAnalysisWorkspace();
  const probe = singleProbe(message?.content);
  const id = "probe:" + message?.id + ":" + probe;
  const title = probe + " · EWAS Profiles";
  const last = useRef("");
  useEffect(() => {
    if (last.current === id) return;
    last.current = id;
    if (probe) openArtifact({ id, title });
    else if (artifact?.id.startsWith("probe:")) closeArtifact();
  }, [probe, id, title, artifact, openArtifact, closeArtifact]);
  if (!probe) return null;
  return (
    <div className="my-3">
      <button
        type="button"
        className="rounded-md border px-3 py-2 text-sm font-medium text-blue-600 hover:bg-muted"
        onClick={() => openArtifact({ id, title })}
      >
        {title} ↗
      </button>
      {artifact?.id === id &&
        portalTarget &&
        createPortal(<ProbeProfiles key={id} probe={probe} />, portalTarget)}
    </div>
  );
}
