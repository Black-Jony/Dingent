import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GenBaseDownload } from "./GenBaseDownload";

const post = vi.fn();
vi.mock("next/navigation", () => ({
  useParams: () => ({ slug: "lab" }),
  usePathname: () => "/guest/lab/chat",
}));
vi.mock("@/lib/api/client", () => ({
  getClientApi: () => ({ http: { post } }),
}));

beforeEach(() => {
  vi.stubGlobal(
    "URL",
    class extends URL {
      static createObjectURL = vi.fn(() => "blob:zip");
      static revokeObjectURL = vi.fn();
    },
  );
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
});
afterEach(() => {
  post.mockReset();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("GenBaseDownload", () => {
  it.each([
    ["gb", "single"],
    ["fasta", "single"],
    ["gb", "merged"],
    ["fasta", "merged"],
  ])("downloads %s in %s mode as a browser file", async (filetype, mode) => {
    post.mockResolvedValueOnce({
      data: new Blob(["ZIP"], { type: "application/zip" }),
    });
    render(
      <GenBaseDownload filelocs={["/a.gbf", "/b.gbf"]} dataType="Protein" />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Download files" }));
    expect(screen.getByRole("radio", { name: "Individual" })).toBeChecked();
    expect(
      screen.getByRole("combobox", { name: "Download format" }),
    ).toHaveValue("gb");
    fireEvent.change(
      screen.getByRole("combobox", { name: "Download format" }),
      { target: { value: filetype } },
    );
    fireEvent.click(
      screen.getByRole("radio", {
        name: mode === "single" ? "Individual" : "Merged",
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: /^Download$/ }));
    await waitFor(() =>
      expect(HTMLAnchorElement.prototype.click).toHaveBeenCalledTimes(1),
    );
    expect(post).toHaveBeenCalledWith(
      "/lab/genbase/download",
      { filelocs: ["/a.gbf", "/b.gbf"], filetype, db_type: "Protein", mode },
      expect.objectContaining({
        responseType: "blob",
        headers: { Authorization: undefined },
      }),
    );
    expect(URL.createObjectURL).toHaveBeenCalledWith(expect.any(Blob));
  });

  it("allows retrying a failed download", async () => {
    post.mockRejectedValueOnce(new Error("upstream"));
    render(<GenBaseDownload filelocs={["/a.gbf"]} dataType="Nucleotide" />);
    fireEvent.click(screen.getByRole("button", { name: "Download files" }));
    fireEvent.click(screen.getByRole("button", { name: /^Download$/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Download failed",
    );
    post.mockResolvedValueOnce({ data: new Blob(["ZIP"]) });
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() =>
      expect(HTMLAnchorElement.prototype.click).toHaveBeenCalledTimes(1),
    );
    expect(post.mock.lastCall?.[1]).toMatchObject({
      db_type: "Nucleotide",
      filetype: "gb",
      mode: "single",
    });
  });
});
