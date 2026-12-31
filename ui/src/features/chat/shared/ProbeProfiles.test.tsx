import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import {
  AnalysisWorkspaceProvider,
  AnalysisWorkspaceSlot,
} from "./AnalysisWorkspace";
import { ProbeProfileTrigger } from "./ProbeProfiles";
import { singleProbe, profilePlot } from "./probe-profiles";

const post = vi.fn().mockResolvedValue({ data: { data: null } });
vi.mock("next/navigation", () => ({
  useParams: () => ({ slug: "lab" }),
  usePathname: () => "/guest/lab/chat",
}));
vi.mock("@/lib/api/client", () => ({
  getClientApi: () => ({ http: { post } }),
}));
vi.mock("next-intl", () => ({ useTranslations: () => (s: string) => s }));
vi.mock("plotly.js-dist-min", () => ({ default: {} }));

it("recognizes only one distinct probe in the user question", () => {
  expect(singleProbe("请查CG05575921与哪些疾病或性状有关")).toBe("cg05575921");
  expect(singleProbe([{ type: "text", text: "cg05575921 cg05575921" }])).toBe(
    "cg05575921",
  );
  expect(singleProbe("cg055759211")).toBeUndefined();
  expect(singleProbe("cg05575921 和 cg06500161")).toBeUndefined();
});
it("uses the portal scores, tissue pairs and survival steps", () => {
  expect(
    profilePlot("baseline", { tauHypo: 0.982682, age: -0.71141 })?.traces[0].r,
  ).toEqual([1, 0, 0, 1, 0]);
  expect(
    profilePlot("disease", {
      tissue: ["t", "a", "a", "b", "b"],
      beta: ["id", "1,200", "NA", "NA", "2,500"],
    })?.traces.map((t) => [t.x, t.y]),
  ).toEqual([
    [["a"], [0.2]],
    [["b"], [0.5]],
  ]);
  const lines = profilePlot("survival", [
    "id",
    0,
    0,
    "1,.5",
    "0,1",
    "0,0",
    "0,2",
    "1,.3",
    "1,0",
    "0,1",
    "0,3",
  ])!.traces;
  expect(lines[1].x).toEqual([2]);
  expect(lines[2].y).toEqual([1, 0.3]);
});
it("opens the workspace, updates disease plots and skips non-cancer survival", async () => {
  render(
    <AnalysisWorkspaceProvider>
      <ProbeProfileTrigger
        message={{ id: "q1", content: "cg05575921与哪些疾病或性状有关" }}
      />
      <AnalysisWorkspaceSlot />
    </AnalysisWorkspaceProvider>,
  );
  const select = await screen.findByRole("combobox");
  await waitFor(() => expect(post).toHaveBeenCalledTimes(3));
  fireEvent.change(select, { target: { value: "d1" } });
  expect(
    await screen.findByText("Survival plot not available for this disease."),
  ).toBeTruthy();
  expect(post.mock.calls.map((c) => c[1].kind)).toEqual([
    "baseline",
    "disease",
    "survival",
    "disease",
  ]);
  fireEvent.click(screen.getAllByLabelText("close")[0]);
  expect(screen.queryByRole("combobox")).toBeNull();
  fireEvent.click(screen.getByText(/EWAS Profiles/));
  expect(await screen.findByRole("combobox")).toBeTruthy();
});
