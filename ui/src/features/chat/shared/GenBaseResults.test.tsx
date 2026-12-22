import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { GenBaseResults, type GenBaseDisplay } from "./GenBaseResults";

const post = vi.fn();

function pagination(position: "top" | "bottom" = "top") {
  return within(screen.getByTestId(`results-pagination-${position}`));
}
vi.mock("next/navigation", () => ({
  useParams: () => ({ slug: "lab" }),
  usePathname: () => "/guest/lab/chat",
}));
vi.mock("@/lib/api/client", () => ({
  getClientApi: () => ({ http: { post } }),
}));

const content: GenBaseDisplay = {
  type: "genbase-search",
  title: "GenBase · Nucleotide",
  sort_rule: "asc",
  result: {
    source: "GenBase",
    term: "human[Organism]",
    data_type: "Nucleotide",
    page: 1,
    page_size: 10,
    total: 11,
    has_next: true,
    items: [{ accession: "first.1" }],
  },
};

it("displays standalone filters and retains them on pagination", async () => {
  const filters = { dataSource: "genbase", seqLength1: 10, seqLength2: 1000 };
  const filtered = {
    ...content,
    result: { ...content.result, term: "", filters },
  };
  post.mockResolvedValueOnce({ data: { ...filtered.result, page: 2 } });
  render(<GenBaseResults content={filtered} />);
  expect(
    screen.getByText("dataSource=genbase; seqLength1=10; seqLength2=1000"),
  ).toBeInTheDocument();
  fireEvent.click(pagination().getByRole("button", { name: "Next" }));
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith(
      "/lab/genbase/query",
      expect.objectContaining({ term: "", filters, page: 2 }),
      expect.anything(),
    ),
  );
});

describe("GenBaseResults", () => {
  it("preserves selection across pages and only selects or clears the current page", async () => {
    const selectable = {
      ...content,
      result: {
        ...content.result,
        items: [{ accession: "first.1", fileloc: "/a.gbf" }],
      },
    };
    post.mockResolvedValueOnce({
      data: {
        ...content.result,
        page: 2,
        has_next: false,
        items: [{ accession: "second.1", fileloc: "/b.gbf" }],
      },
    });
    render(<GenBaseResults content={selectable} />);
    fireEvent.click(screen.getByRole("checkbox", { name: "Select first.1" }));
    expect(screen.getByText("1 selected")).toBeInTheDocument();
    fireEvent.click(pagination().getByRole("button", { name: "Next" }));
    await screen.findByText("second.1");
    expect(
      screen.getByRole("checkbox", { name: "Select second.1" }),
    ).not.toBeChecked();
    fireEvent.click(
      screen.getByRole("checkbox", { name: "Select current page" }),
    );
    expect(screen.getByText("2 selected")).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("checkbox", { name: "Select current page" }),
    );
    expect(screen.getByText("1 selected")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Clear selection" }));
    expect(
      screen.getByRole("button", { name: "Download files" }),
    ).toHaveAttribute("aria-disabled", "true");
  });

  it("disables selection for records without fileloc", () => {
    render(<GenBaseResults content={content} />);
    expect(
      screen.getByRole("checkbox", { name: "Select first.1" }),
    ).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Download files" }),
    ).toHaveAttribute("aria-disabled", "true");
  });

  it("renders the requested columns in order and preserves missing field placeholders", () => {
    render(<GenBaseResults content={content} />);
    expect(
      screen
        .getAllByRole("columnheader")
        .slice(1)
        .map((header) => header.textContent),
    ).toEqual([
      "accession",
      "organism",
      "geolocation",
      "isolate",
      "host",
      "length",
      "moltype",
      "dataSource",
      "collectionDate",
    ]);
    expect(
      screen
        .getAllByRole("cell")
        .slice(1)
        .map((cell) => cell.textContent),
    ).toEqual(["first.1", ...Array(8).fill("—")]);
  });

  it("lets the user click page four and marks it as the active page", async () => {
    const fourPages = {
      ...content,
      result: { ...content.result, total: 400, page_size: 100 },
    };
    post.mockResolvedValueOnce({
      data: {
        ...fourPages.result,
        page: 4,
        has_next: false,
        items: [{ accession: "fourth.1" }],
      },
    });
    render(<GenBaseResults content={fourPages} />);
    fireEvent.click(pagination().getByRole("button", { name: "Page 4 of 4" }));
    await screen.findByText("fourth.1");
    for (const position of ["top", "bottom"] as const) {
      expect(
        pagination(position).getByRole("button", { name: "Page 4 of 4" }),
      ).toHaveAttribute("aria-current", "page");
      expect(
        pagination(position).getByRole("button", { name: "Next" }),
      ).toBeDisabled();
    }
    expect(post.mock.lastCall?.[1]).toMatchObject({
      page: 4,
      length: 100,
      term: content.result.term,
    });
  });

  it("explains when the running backend has not loaded the query route", async () => {
    post.mockRejectedValueOnce({
      isAxiosError: true,
      response: { status: 404 },
    });
    render(<GenBaseResults content={content} />);
    fireEvent.click(pagination().getByRole("button", { name: "Next" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Restart the backend",
    );
    expect(screen.getByRole("button", { name: "Retry" })).toBeEnabled();
  });

  it("jumps to a requested page through the same query endpoint", async () => {
    post.mockResolvedValueOnce({
      data: { ...content.result, page: 2, has_next: false, items: [] },
    });
    render(<GenBaseResults content={content} />);
    fireEvent.change(pagination("bottom").getByRole("spinbutton"), {
      target: { value: "2" },
    });
    fireEvent.submit(
      pagination("bottom").getByRole("spinbutton").closest("form")!,
    );
    await waitFor(() =>
      expect(pagination().getByRole("button", { name: "Next" })).toBeDisabled(),
    );
    expect(post.mock.lastCall?.[1]).toMatchObject({
      page: 2,
      term: content.result.term,
    });
    expect(post.mock.lastCall?.[2].headers).toEqual({
      Authorization: undefined,
    });
  });

  it("requests the next page directly and retains it across equivalent history snapshots", async () => {
    post.mockResolvedValueOnce({
      data: {
        ...content.result,
        page: 2,
        has_next: false,
        items: [{ accession: "last.1" }],
      },
    });
    const { rerender } = render(<GenBaseResults content={content} />);
    expect(
      pagination().getByRole("button", { name: "Previous" }),
    ).toBeDisabled();
    fireEvent.click(pagination().getByRole("button", { name: "Next" }));
    await screen.findByText("last.1");
    expect(post).toHaveBeenLastCalledWith(
      "/lab/genbase/query",
      {
        term: "human[Organism]",
        data_type: "Nucleotide",
        sort_rule: "asc",
        page: 2,
        length: 10,
      },
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
    expect(screen.queryByText("first.1")).not.toBeInTheDocument();
    expect(pagination().getByRole("button", { name: "Next" })).toBeDisabled();
    rerender(<GenBaseResults content={structuredClone(content)} />);
    expect(screen.getByText("last.1")).toBeInTheDocument();
  });

  it("preserves current rows on failure and lets the user retry", async () => {
    post.mockRejectedValueOnce(new Error("upstream"));
    render(<GenBaseResults content={content} />);
    fireEvent.click(pagination().getByRole("button", { name: "Next" }));
    await screen.findByRole("alert");
    expect(screen.getByText("first.1")).toBeInTheDocument();
    post.mockResolvedValueOnce({
      data: { ...content.result, page: 2, has_next: false, items: [] },
    });
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() =>
      expect(screen.queryByRole("alert")).not.toBeInTheDocument(),
    );
    expect(pagination().getByRole("button", { name: "Next" })).toBeDisabled();
  });

  it("resets to page one when changing the page size", async () => {
    post.mockResolvedValueOnce({
      data: { ...content.result, page_size: 100, has_next: false, items: [] },
    });
    render(<GenBaseResults content={content} />);
    fireEvent.change(pagination().getByRole("combobox"), {
      target: { value: "100" },
    });
    await waitFor(() =>
      expect(pagination().getByRole("button", { name: "Next" })).toBeDisabled(),
    );
    expect(pagination("bottom").getByRole("combobox")).toHaveValue("100");
    expect(post.mock.lastCall?.[1]).toMatchObject({ page: 1, length: 100 });
  });

  it("reloads a stored 20-row page with a supported page size", async () => {
    post.mockClear();
    const result = { ...content.result, total: 41 };
    post.mockResolvedValueOnce({ data: result });
    render(
      <GenBaseResults
        content={{
          ...content,
          result: { ...result, page: 2, page_size: 20, items: [] },
        }}
      />,
    );

    await screen.findByText("first.1");
    expect(post).toHaveBeenCalledTimes(1);
    expect(post.mock.lastCall?.[1]).toMatchObject({ page: 1, length: 10 });
    for (const position of ["top", "bottom"] as const) {
      const selector = pagination(position).getByRole<HTMLSelectElement>(
        "combobox",
      );
      expect(Array.from(selector.options, (option) => option.value)).toEqual([
        "10",
        "50",
        "100",
      ]);
      expect(selector).toHaveValue("10");
    }
  });
});
