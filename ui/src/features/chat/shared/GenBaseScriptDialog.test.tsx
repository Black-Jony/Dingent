import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { GenBaseScriptDialog } from "./GenBaseScriptDialog";
import type { GenBaseDisplay } from "./GenBaseResults";

const content: GenBaseDisplay = {
  type: "genbase-search",
  title: "GenBase",
  sort_rule: "desc",
  result: {
    source: "GenBase",
    term: "human[Organism]",
    data_type: "Nucleotide",
    page: 2,
    page_size: 10,
    total: 12,
    has_next: false,
    items: [],
  },
};

describe("GenBaseScriptDialog", () => {
  it("previews and copies complete scripts, switches type, and saves a script file", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    const createObjectURL = vi.fn().mockReturnValue("blob:script");
    vi.stubGlobal(
      "URL",
      Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() }),
    );
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(function (this: HTMLAnchorElement) {
        expect(this.download).toBe("genbase_download.sh");
      });
    render(<GenBaseScriptDialog content={content} />);
    fireEvent.click(screen.getByRole("button", { name: "Download Script" }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByLabelText("Script preview").textContent).toContain(
      "python3 - <<'GENBASE_PYTHON'",
    );
    fireEvent.click(screen.getByRole("button", { name: "Copy" }));
    await screen.findByRole("button", { name: "Copied" });
    expect(writeText.mock.calls[0][0]).toContain("ZIP: {archive}");
    fireEvent.change(screen.getByRole("combobox"), {
      target: { value: "curl" },
    });
    expect(screen.getByLabelText("Script preview").textContent).toContain(
      "#!/usr/bin/env bash",
    );
    fireEvent.click(screen.getByRole("button", { name: "Save script" }));
    expect(createObjectURL).toHaveBeenCalledOnce();
    expect(click).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("button", { name: "Copy" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(2));
    expect(writeText.mock.calls[1][0]).toContain("--data-urlencode");
    click.mockRestore();
    vi.unstubAllGlobals();
  });
});
