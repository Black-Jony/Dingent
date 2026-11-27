import { fireEvent, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it, vi } from "vitest";
import english from "../../../../messages/en.json";
import chinese from "../../../../messages/zh-CN.json";
import { GenBaseDownload } from "./GenBaseDownload";

vi.mock("next-intl", async (importOriginal) =>
  importOriginal<typeof import("next-intl")>(),
);
vi.mock("next/navigation", () => ({
  useParams: () => ({ slug: "lab" }),
  usePathname: () => "/lab/chat",
}));
vi.mock("@/lib/api/client", () => ({ getClientApi: vi.fn() }));

describe("GenBase download selection hint", () => {
  it("follows the selected interface language", () => {
    const { rerender } = render(
      <NextIntlClientProvider locale="en" messages={english}>
        <GenBaseDownload filelocs={[]} dataType="Protein" />
      </NextIntlClientProvider>,
    );
    expect(
      screen.queryByText("Select records before downloading."),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Download files" }));
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Download files" }),
    ).toHaveAccessibleDescription("Select records before downloading.");
    rerender(
      <NextIntlClientProvider locale="zh-CN" messages={chinese}>
        <GenBaseDownload filelocs={[]} dataType="Protein" />
      </NextIntlClientProvider>,
    );
    expect(screen.getByText("请先勾选需要下载的数据")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "下载文件" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    expect(
      screen.queryByText("Select records before downloading."),
    ).not.toBeInTheDocument();
  });

  it("hides the hint after selection and restores it after clearing selection", () => {
    const view = (filelocs: string[]) => (
      <NextIntlClientProvider locale="zh-CN" messages={chinese}>
        <GenBaseDownload filelocs={filelocs} dataType="Protein" />
      </NextIntlClientProvider>
    );
    const { rerender } = render(view([]));
    fireEvent.click(screen.getByRole("button", { name: "下载文件" }));
    rerender(view(["/record.gbf"]));
    expect(
      screen.queryByText("请先勾选需要下载的数据"),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "下载文件" })).toBeEnabled();
    rerender(view([]));
    expect(
      screen.getByRole("button", { name: "下载文件" }),
    ).toHaveAccessibleDescription("请先勾选需要下载的数据");
  });
});
