import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { GwhResults, type GwhDisplay } from "./GwhResults";
const post = vi.fn();
const get = vi.fn();
vi.mock("next/navigation", () => ({
  useParams: () => ({ slug: "lab" }),
  usePathname: () => "/guest/lab/chat",
}));
vi.mock("@/lib/api/client", () => ({
  getClientApi: () => ({ http: { post, get } }),
}));
vi.mock("./GwhDownloadMarkdown", () => ({
  GwhDownloadMarkdown: ({ content }: { content: string }) => (
    <div>{content}</div>
  ),
}));
const content: GwhDisplay = {
  type: "gwh-search",
  title: "GWH",
  query: { species: "Animals", source: "NCBI" },
  result: {
    totalHits: 11,
    length: 10,
    page: 1,
    data: [
      {
        title: "first",
        attrs: {
          accession: "first.1",
          genome_representation: "Full Genome",
          assembly_level: "Complete genome",
        },
      },
    ],
  },
};
describe("GWH pagination", () => {
  it("shows the title and active filters without pagination or sorting parameters", () => {
    render(
      <GwhResults
        content={{
          ...content,
          query: {
            ...content.query,
            scientific_name: "Scyphozoa",
            exclude_unreleased: false,
            query_box: "",
            bioproject: null,
            page: 1,
            length: 10,
            sort_by: "attrs.accession.keyword",
            sort_order: "ASC",
          },
        }}
      />,
    );
    expect(screen.getByRole("heading", { name: "GWH" })).toBeVisible();
    const conditions = screen.getByText(/species=Animals/);
    expect(conditions).toHaveTextContent(
      "species=Animals; source=NCBI; scientific_name=Scyphozoa; exclude_unreleased=false",
    );
    expect(conditions).not.toHaveTextContent(
      /page=|length=|sort_|query_box=|bioproject=/,
    );
  });

  it("preserves filters and refreshes both distributions when paging or resizing", async () => {
    const second = {
      title: "second",
      attrs: {
        accession: "second.1",
        genome_representation: "Partial Genome",
        assembly_level: "Draft genome in contig level",
      },
    };
    post
      .mockResolvedValueOnce({
        data: { ...content.result, page: 2, data: [second] },
      })
      .mockResolvedValueOnce({
        data: {
          ...content.result,
          length: 50,
          data: [
            ...content.result.data,
            second,
            { title: "third", attrs: { genome_representation: "Full Genome" } },
          ],
        },
      });
    render(<GwhResults content={content} />);
    const top = within(screen.getByTestId("results-pagination-top"));
    const bottom = within(screen.getByTestId("results-pagination-bottom"));
    await vi.dynamicImportSettled();
    await screen.findByText("Current page distribution");
    const genome = within(
      screen
        .getByText("Genome representation", { selector: "figcaption" })
        .closest("figure")!,
    );
    const assembly = within(
      screen
        .getByText("Assembly level", { selector: "figcaption" })
        .closest("figure")!,
    );
    expect(genome.getByRole("listitem")).toHaveTextContent(
      "Full Genome1 · 100%",
    );
    expect(assembly.getByRole("listitem")).toHaveTextContent(
      "Complete genome1 · 100%",
    );

    fireEvent.click(top.getByRole("button", { name: "Next" }));
    await screen.findByText(/second.1/);
    expect(genome.getByRole("listitem")).toHaveTextContent(
      "Partial Genome1 · 100%",
    );
    expect(assembly.getByRole("listitem")).toHaveTextContent(
      "Draft genome in contig level1 · 100%",
    );
    expect(post.mock.calls[0][1]).toEqual({
      species: "Animals",
      source: "NCBI",
      page: 2,
      length: 10,
    });
    for (const pagination of [top, bottom]) {
      expect(pagination.getByRole("button", { name: "Next" })).toBeDisabled();
      expect(
        pagination.getByRole("button", { name: "Page 2 of 2" }),
      ).toHaveAttribute("aria-current", "page");
    }
    fireEvent.change(bottom.getByRole("combobox"), { target: { value: "50" } });
    await screen.findByText(/first.1/);
    expect(top.getByRole("combobox")).toHaveValue("50");
    expect(bottom.getByRole("combobox")).toHaveValue("50");
    expect(genome.getByText("Full Genome").closest("li")).toHaveTextContent(
      "2 · 66.7%",
    );
    expect(genome.getByText("Partial Genome").closest("li")).toHaveTextContent(
      "1 · 33.3%",
    );
    expect(assembly.getAllByText("1 · 33.3%")).toHaveLength(3);
    expect(assembly.getByText("-")).toBeVisible();
    expect(post.mock.calls[1][1]).toEqual({
      species: "Animals",
      source: "NCBI",
      page: 1,
      length: 50,
    });
  });

  it("reloads a stored one-row page with a supported page size", async () => {
    post.mockReset();
    post.mockResolvedValueOnce({ data: content.result });
    render(
      <GwhResults
        content={{
          ...content,
          result: { ...content.result, page: 2, length: 1, data: [] },
        }}
      />,
    );

    await screen.findByText(/first.1/);
    expect(post).toHaveBeenCalledTimes(1);
    expect(post.mock.lastCall?.[1]).toEqual({
      ...content.query,
      page: 1,
      length: 10,
    });
    const selectors = screen.getAllByRole<HTMLSelectElement>("combobox");
    expect(selectors).toHaveLength(2);
    for (const selector of selectors) {
      expect(Array.from(selector.options, (option) => option.value)).toEqual([
        "10",
        "50",
        "100",
      ]);
      expect(selector).toHaveValue("10");
    }
  });

  it("downloads selections across pages directly as one ZIP, without a format dropdown", async () => {
    post.mockReset();
    const firstDownload =
      "<a href='https://download.cncb.ac.cn/assembly/a/dna.gz'>DNA</a> <a href='https://download.cncb.ac.cn/assembly/a/gff.gz'>GFF</a>";
    const secondDownload =
      "<a href='https://download.cncb.ac.cn/gwh/b/protein.gz'>Protein</a>";
    const first = {
      title: "first",
      attrs: { accession: "first.1", download: firstDownload },
    };
    const second = {
      title: "second",
      attrs: { accession: "second.1", download: secondDownload },
    };
    post
      .mockResolvedValueOnce({
        data: { ...content.result, page: 2, data: [second] },
      })
      .mockResolvedValueOnce({
        status: 202,
        data: { text: async () => JSON.stringify({ job_id: "gwh-job" }) },
      });
    get
      .mockResolvedValueOnce({ data: { status: "preparing" } })
      .mockResolvedValueOnce({ data: { status: "ready" } })
      .mockResolvedValueOnce({
        data: new Blob(["zip"], { type: "application/zip" }),
      });
    const createObjectURL = vi.fn().mockReturnValue("blob:gwh");
    vi.stubGlobal(
      "URL",
      Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() }),
    );
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(function (this: HTMLAnchorElement) {
        expect(this.download).toBe("gwh.zip");
      });
    try {
      render(
        <GwhResults
          content={{ ...content, result: { ...content.result, data: [first] } }}
        />,
      );
      fireEvent.click(screen.getByRole("button", { name: "Download files" }));
      expect(
        screen.getByText("Select records before downloading."),
      ).toBeInTheDocument();
      expect(post).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole("checkbox", { name: "Select first" }));
      fireEvent.click(
        within(screen.getByTestId("results-pagination-bottom")).getByRole(
          "button",
          { name: "Next" },
        ),
      );
      await screen.findByRole("checkbox", { name: "Select second" });
      fireEvent.click(
        screen.getByRole("checkbox", { name: "Select current page" }),
      );
      expect(screen.getByText("2 selected")).toBeVisible();
      fireEvent.click(screen.getByRole("button", { name: "Download files" }));
      await waitFor(() => expect(click).toHaveBeenCalledOnce(), {
        timeout: 3000,
      });
      expect(post.mock.calls[1][0]).toBe("/lab/gwh/download");
      expect(post.mock.calls[1][1]).toEqual({
        assemblies: [
          { title: "first", download: firstDownload },
          { title: "second", download: secondDownload },
        ],
      });
      expect(post.mock.calls[1][2].headers).toEqual({
        Authorization: undefined,
      });
      expect(click).toHaveBeenCalledOnce();
      expect(get).toHaveBeenLastCalledWith(
        "/lab/gwh/download/gwh-job/file",
        expect.objectContaining({ responseType: "blob" }),
      );
      expect(screen.getAllByRole("combobox")).toHaveLength(2); // The top and bottom page-size selectors.
      fireEvent.click(screen.getByRole("button", { name: "Clear selection" }));
      expect(
        screen.getByRole("checkbox", { name: "Select second" }),
      ).not.toBeChecked();
    } finally {
      click.mockRestore();
      vi.unstubAllGlobals();
    }
  });
});
