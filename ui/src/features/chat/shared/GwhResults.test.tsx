import { fireEvent, render, screen, waitFor } from "@testing-library/react";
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
    data: [{ title: "first", attrs: { accession: "first.1" } }],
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

  it("preserves filters, changes pages and resets the page when resizing", async () => {
    post
      .mockResolvedValueOnce({
        data: {
          ...content.result,
          page: 2,
          data: [{ title: "second", attrs: { accession: "second.1" } }],
        },
      })
      .mockResolvedValueOnce({ data: { ...content.result, length: 20 } });
    render(<GwhResults content={content} />);
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await screen.findByText(/second.1/);
    expect(post.mock.calls[0][1]).toEqual({
      species: "Animals",
      source: "NCBI",
      page: 2,
      length: 10,
    });
    expect(screen.getByRole("button", { name: "Next" })).toBeDisabled();
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "20" } });
    await screen.findByText(/first.1/);
    expect(post.mock.calls[1][1]).toEqual({
      species: "Animals",
      source: "NCBI",
      page: 1,
      length: 20,
    });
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
      fireEvent.click(screen.getByRole("button", { name: "Next" }));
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
      expect(screen.getAllByRole("combobox")).toHaveLength(1); // Only the existing page-size selector.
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
