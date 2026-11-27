import { fireEvent, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it, vi } from "vitest";
import english from "../../../../messages/en.json";
import chinese from "../../../../messages/zh-CN.json";
import japanese from "../../../../messages/ja.json";
import french from "../../../../messages/fr.json";
import spanish from "../../../../messages/es.json";
import russian from "../../../../messages/ru.json";
import arabic from "../../../../messages/ar.json";
import { GenBaseScriptDialog } from "./GenBaseScriptDialog";
import type { GenBaseDisplay } from "./GenBaseResults";

vi.mock("next-intl", async (importOriginal) =>
  importOriginal<typeof import("next-intl")>(),
);

const content: GenBaseDisplay = {
  type: "genbase-search",
  title: "GenBase",
  sort_rule: "desc",
  result: {
    source: "GenBase",
    term: "human[Organism]",
    data_type: "Nucleotide",
    page: 1,
    page_size: 10,
    total: 12,
    has_next: true,
    items: [],
  },
};

describe("full data download script localization", () => {
  it("updates the button and open dialog when the interface language changes", () => {
    const view = (locale: string, messages: typeof english) => (
      <NextIntlClientProvider locale={locale} messages={messages}>
        <GenBaseScriptDialog content={content} />
      </NextIntlClientProvider>
    );
    const { rerender, container } = render(view("en", english));
    fireEvent.click(screen.getByRole("button", { name: "Download Script" }));
    for (const [locale, messages] of [
      ["zh-CN", chinese],
      ["ja", japanese],
      ["fr", french],
      ["es", spanish],
      ["ru", russian],
      ["ar", arabic],
      ["en", english],
    ] as const) {
      rerender(view(locale, messages));
      expect(
        screen.getByRole("heading", { name: messages.Renderer.scriptTitle }),
      ).toBeVisible();
      expect(
        container.querySelector('[data-slot="dialog-trigger"]'),
      ).toHaveAccessibleName(messages.Renderer.scriptTitle);
    }
  });
});
