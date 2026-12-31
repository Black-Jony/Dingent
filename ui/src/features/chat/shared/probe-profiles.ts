export const diseases = [
  ["c1", "acute myeloid leukemia"],
  ["c2", "adrenocortical carcinoma"],
  ["c3", "breast cancer"],
  ["c4", "cervical cancer"],
  ["c5", "cholangiocarcinoma"],
  ["c6", "clear cell renal cell carcinoma"],
  ["c7", "colorectal cancer"],
  ["c39", "diffuse large B-cell lymphoma"],
  ["c8", "endometrial cancer"],
  ["c9", "esophageal carcinoma"],
  ["c10", "follicular variant of papillary thyroid carcinoma"],
  ["c11", "glioblastoma"],
  ["c12", "glioma"],
  ["c13", "head and neck squamous-cell carcinoma"],
  ["c14", "hepatocellular carcinoma"],
  ["c15", "kidney renal papillary cell carcinoma"],
  ["c16", "lung adenocarcinoma"],
  ["c17", "lung squamous cell carcinoma"],
  ["c18", "melanoma"],
  ["c19", "mesothelioma"],
  ["c20", "neuroblastoma"],
  ["c21", "osteosarcoma"],
  ["c22", "pancreatic cancer"],
  ["c23", "papillary thyroid cancer"],
  ["c24", "papillary transitional cell carcinoma"],
  ["c25", "pediatric acute myeloid leukemia"],
  ["c26", "pheochromocytoma"],
  ["c27", "prostate cancer"],
  ["c28", "renal cell carcinoma"],
  ["c29", "sarcoma"],
  ["c30", "sporadic prostate tumor"],
  ["c31", "stomach cancer"],
  ["c32", "testicular cancer"],
  ["c33", "thymoma"],
  ["c34", "thyroid cancer"],
  ["c35", "thyroid nodule"],
  ["c36", "transitional cell carcinoma"],
  ["c37", "uveal melanoma"],
  ["c38", "uterine carcinosarcoma"],
  ["d1", "Parkinson's disease"],
  ["d2", "rheumatoid arthritis"],
  ["d3", "Ulcerative colitis"],
  ["d4", "multiple sclerosis"],
  ["d5", "stroke"],
  ["d6", "psoriasis"],
  ["d7", "systemic insulin resistance"],
  ["d8", "schizophrenia"],
  ["d9", "type 2 diabetes"],
  ["d10", "preeclampsia"],
  ["d11", "Silver Russell syndrome"],
  ["d12", "systemic lupus erythematosus"],
  ["d13", "panic disorder"],
  ["d14", "Huntington's disease"],
  ["d15", "Down syndrome"],
  ["d16", "Graves' disease"],
  ["d17", "autism spectrum disorder"],
  ["d18", "Sjogren's syndrome"],
  ["d19", "Kabuki syndrome"],
  ["d20", "respiratory allergy"],
  ["d21", "spina bifida"],
  ["d22", "nephrogenic rest"],
  ["d23", "childhood asthma"],
  ["d24", "asthma"],
  ["d25", "Crohn's disease"],
  ["d26", "Alzheimer's disease"],
  ["d27", "intellectual disability and congenital anomalies"],
  ["d28", "systemic sclerosis"],
] as const;

export function singleProbe(content: unknown) {
  const text = Array.isArray(content)
    ? content.map((block) => block?.text ?? "").join(" ")
    : content;
  if (typeof text !== "string") return;
  const ids = new Set(
    text.toLowerCase().match(/(?<![a-z0-9])cg[0-9]{8}(?![a-z0-9])/g),
  );
  return ids.size === 1 ? [...ids][0] : undefined;
}

export type Kind = "baseline" | "disease" | "survival";
type Trace = Record<string, unknown>;
export interface Plot {
  traces: Trace[];
  layout: Record<string, unknown>;
}
const legend = { orientation: "h", x: 0.5, xanchor: "center", y: -0.24 };
const margin = { l: 54, r: 16, t: 18, b: 105 };

export function profilePlot(kind: Kind, raw: unknown): Plot | null {
  if (!raw || typeof raw !== "object") return null;
  const row = raw as Record<string, unknown>;
  if (kind === "baseline") {
    const v = (key: string, scale: number) =>
      (parseFloat(String(row[key])) || 0) / scale;
    const axes = ["Tissue", "Variance", "Ancestry", "Aging", "Sex"];
    const scores = [
      Math.max(v("tauHyper", 0.988335), v("tauHypo", 0.982682)),
      v("betaVar", 0.212779),
      Math.max(v("raceHyper", 0.958094), v("raceHypo", 0.976569)),
      Math.abs(v("age", 0.71141)),
      Math.abs(v("sex", 0.594803)),
    ];
    return {
      traces: [
        {
          type: "scatterpolar",
          theta: axes,
          r: scores,
          fill: "toself",
          fillcolor: "rgba(43,140,190,.4)",
          line: { color: "#2b8cbe" },
          hovertemplate: "%{theta}: %{r:.4f}<extra></extra>",
        },
      ],
      layout: {
        showlegend: false,
        margin: { l: 65, r: 65, t: 35, b: 35 },
        polar: {
          gridshape: "linear",
          angularaxis: {
            rotation: 90,
            gridcolor: "#85a8ff",
            linecolor: "#85a8ff",
            categoryorder: "array",
            categoryarray: axes,
          },
          radialaxis: {
            range: [0, 1],
            dtick: 0.2,
            showticklabels: false,
            ticks: "",
            gridcolor: "#85a8ff",
            visible: true,
            showline: false,
          },
        },
      },
    };
  }
  if (kind === "disease") {
    const { tissue, beta } = row;
    if (!Array.isArray(tissue) || !Array.isArray(beta)) return null;
    const traces = ["Case", "Control"]
      .map((name, index) => {
        const x: string[] = [],
          y: number[] = [];
        // DataHub interleaves the two groups per tissue. Match the portal's first-value skip.
        for (let i = 1 + index; i < tissue.length; i += 2) {
          if (typeof beta[i] !== "string" || beta[i] === "NA") continue;
          for (const token of beta[i].split(",").slice(1)) {
            const value = parseInt(token, 10) / 1000;
            if (Number.isFinite(value)) {
              x.push(tissue[i]);
              y.push(value);
            }
          }
        }
        return {
          type: "violin",
          x,
          y,
          name,
          side: index ? "positive" : "negative",
          scalegroup: name,
          bandwidth: 0.05,
          meanline: { visible: true },
          points: false,
          fillcolor: index ? "#faa1a1" : "#69bbda",
          line: { color: index ? "#ff1717" : "#0080ff" },
          hoveron: "points+kde",
        };
      })
      .filter((t) => t.y.length);
    const count = new Set(traces.flatMap((trace) => trace.x)).size;
    return traces.length
      ? {
          traces,
          layout: {
            margin,
            legend,
            violinmode: "overlay",
            violingap: 0,
            violingroupgap: 0,
            xaxis: {
              type: "category",
              range: [-0.58, count - 0.42],
              automargin: true,
            },
            yaxis: { title: { text: "β" } },
          },
        }
      : null;
  }
  if (!Array.isArray(raw)) return null;
  const traces: Trace[] = [];
  for (const start of [3, 7]) {
    const series = raw.slice(start, start + 4);
    if (series.length !== 4 || series.some((v) => typeof v !== "string"))
      continue;
    const [p, censored, events, time] = series.map((s) =>
      s.split(",").map(parseFloat),
    );
    const group = start === 3 ? "High" : "Low",
      color = start === 3 ? "#d9534f" : "#337ab7";
    const indices = time
      .map((_: number, i: number) => i)
      .filter((i: number) => Number.isFinite(time[i]) && Number.isFinite(p[i]));
    if (!indices.length) continue;
    const markers = indices.filter(
      (i: number) => censored[i] > 0 || events[i] > 0,
    );
    traces.push(
      {
        type: "scatter",
        mode: "lines",
        name: group + " (n=" + indices.length + ")",
        x: indices.map((i: number) => time[i]),
        y: indices.map((i: number) => p[i]),
        line: { shape: "hv", color },
      },
      {
        type: "scatter",
        mode: "markers",
        name: "Censored " + group,
        x: markers.map((i: number) => time[i]),
        y: markers.map((i: number) => p[i]),
        marker: { color, size: 7, opacity: 0.75 },
      },
    );
  }
  return traces.length
    ? {
        traces,
        layout: {
          margin,
          legend,
          xaxis: {
            title: { text: "Survival Time (years)" },
            rangemode: "tozero",
          },
          yaxis: { title: { text: "Survival Probability" }, range: [0, 1.05] },
        },
      }
    : null;
}
