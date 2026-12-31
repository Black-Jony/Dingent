import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { EwasResults, type EwasDisplay } from "./EwasResults";
import { prepareGwhMessages } from "./gwh-messages";

const post = vi.fn();
vi.mock("next/navigation", () => ({
  useParams: () => ({ slug: "lab" }),
  usePathname: () => "/guest/lab/chat",
}));
vi.mock("@/lib/api/client", () => ({
  getClientApi: () => ({ http: { post } }),
}));

const content: EwasDisplay = {
  type: "ewas-search",
  tool: "ewas_atlas_search_traits",
  title: "EWAS Atlas · Traits",
  query: { probeId: "cg06500161" },
  result: {
    page: 1,
    pageSize: 10,
    offset: 0,
    total: 991,
    rows: Array.from({ length: 10 }, (_, i) => ({ trait: "trait-" + i })),
  },
};

describe("EWAS results", () => {
  it("shows the compact page range and replays only the original filters", async () => {
    post.mockResolvedValueOnce({
      data: {
        ...content.result,
        page: 100,
        offset: 990,
        rows: [{ trait: "last trait" }],
      },
    });
    render(<EwasResults content={content} />);
    expect(screen.getByRole("navigation").textContent).toBe("123456…100");
    expect(screen.getByRole("button", { name: "1" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    fireEvent.click(screen.getByRole("button", { name: "100" }));
    expect(await screen.findByText("last trait")).toBeVisible();
    expect(post).toHaveBeenCalledWith(
      "/lab/ewas/query",
      { tool: content.tool, query: content.query, page: 100 },
      expect.objectContaining({ headers: { Authorization: undefined } }),
    );
    expect(screen.getByRole("navigation").lastElementChild).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "1" }));
    expect(screen.getByText("trait-0")).toBeVisible();
  });

  it("retains rows after failure and retries the requested page", async () => {
    post
      .mockRejectedValueOnce(new Error())
      .mockResolvedValueOnce({
        data: {
          ...content.result,
          page: 2,
          offset: 10,
          rows: [{ "sample id": "GSM123" }],
        },
      });
    render(
      <EwasResults
        content={{
          ...content,
          tool: "search_ewas_datahub_samples",
          query: { filters: [{ field: "sex", val: "male" }] },
        }}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "2" }));
    const warning = await screen.findByRole("alert");
    expect(screen.getByText("trait-0")).toBeVisible();
    fireEvent.click(warning.querySelector("button")!);
    expect(await screen.findByText("GSM123")).toBeVisible();
  });

  it("fills partial pages requested by the model", async () => {
    post.mockResolvedValueOnce({ data: content.result });
    render(
      <EwasResults
        content={{
          ...content,
          result: { ...content.result, rows: [{ trait: "only one" }] },
        }}
      />,
    );
    await waitFor(() => expect(screen.getByText("trait-9")).toBeVisible());
  });

  it("defers an EWAS activity until the answer ends and preserves history", () => {
    const activity = {
      role: "activity" as const,
      id: "query",
      activityType: "a2ui-surface",
      content: [content],
    };
    const answer = {
      role: "assistant" as const,
      id: "answer",
      content: "Summary",
    };
    expect(prepareGwhMessages([activity, answer], true)).toEqual([answer]);
    expect(prepareGwhMessages([activity, answer], false)).toEqual([
      answer,
      activity,
    ]);
  });
});
