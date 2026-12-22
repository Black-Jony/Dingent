import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";

test("shows GenBase results after execution and paginates without another model run", async ({
  page,
}) => {
  const result = {
    source: "GenBase",
    term: "Homo sapiens[Organism]",
    data_type: "Nucleotide",
    page: 1,
    page_size: 100,
    total: 400,
    has_next: true,
    items: [
      {
        accession: "first.1",
        fileloc: "/first.gbf",
        definition: "First sequence",
        organism: "Homo sapiens",
        length: "100",
        moltype: "DNA",
        dataSource: "GenBase",
      },
    ],
  };
  await page
    .context()
    .addCookies([
      { name: "dingent-locale", value: "en", domain: "127.0.0.1", path: "/" },
    ]);
  await page.route(/\/chat\/agent\/.*\/connect$/, (route) =>
    route.fulfill({ status: 200, contentType: "text/event-stream", body: "" }),
  );
  const requestedPages: number[] = [];
  const downloadRequests: unknown[] = [];
  const zip = Buffer.from(
    "UEsDBBQAAAAAABR5dF0TNrfiDgAAAA4AAAAOAAAAc2VxdWVuY2UuZmFzdGE+ZXhhbXBsZQpBQ1RHClBLAQIUABQAAAAAABR5dF0TNrfiDgAAAA4AAAAOAAAAAAAAAAAAAACAAQAAAABzZXF1ZW5jZS5mYXN0YVBLBQYAAAAAAQABADwAAAA6AAAAAAA=",
    "base64",
  );
  await page.route(/\/genbase\/download$/, async (route) => {
    downloadRequests.push(route.request().postDataJSON());
    await route.fulfill({ contentType: "application/zip", body: zip });
  });
  await page.route(/\/genbase\/query$/, async (route) => {
    const requestedPage = route.request().postDataJSON().page;
    requestedPages.push(requestedPage);
    expect(route.request().postDataJSON()).toEqual({
      term: result.term,
      data_type: "Nucleotide",
      sort_rule: "desc",
      page: requestedPage,
      length: 100,
    });
    await route.fulfill({
      json: {
        ...result,
        page: requestedPage,
        has_next: requestedPage < 4,
        items: [
          {
            ...result.items[0],
            accession: `page-${requestedPage}.1`,
            fileloc: `/page-${requestedPage}.gbf`,
            definition: "Last sequence",
          },
        ],
      },
    });
  });
  await page.addInitScript((initialResult) => {
    window.localStorage.setItem(
      "dingent_visitor_id",
      "018f4d80-0000-7000-8000-000000000001",
    );
    window.localStorage.setItem(
      "currentChatThreadId:playwright-e2e:018f4d80-0000-7000-8000-000000000001",
      "",
    );
    const originalFetch = window.fetch.bind(window);
    const controls = window as typeof window & {
      genbaseRunCount: number;
      finishGenBaseRun?: () => void;
    };
    controls.genbaseRunCount = 0;
    window.fetch = async (request, init) => {
      const url = request instanceof Request ? request.url : String(request);
      if (!/\/chat\/agent\/.*\/run$/.test(url))
        return originalFetch(request, init);
      controls.genbaseRunCount++;
      const input = JSON.parse(String(init?.body));
      const encoder = new TextEncoder();
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          const send = (event: Record<string, unknown>) =>
            controller.enqueue(
              encoder.encode(`data: ${JSON.stringify(event)}\n\n`),
            );
          send({
            type: "RUN_STARTED",
            threadId: input.threadId,
            runId: input.runId,
          });
          send({
            type: "TEXT_MESSAGE_START",
            messageId: "answer",
            role: "assistant",
          });
          send({
            type: "TEXT_MESSAGE_CONTENT",
            messageId: "answer",
            delta: "Found 400 sequences.",
          });
          send({
            type: "ACTIVITY_SNAPSHOT",
            messageId: "call:activity",
            activityType: "a2ui-surface",
            content: {
              type: "genbase-search",
              title: "GenBase · Nucleotide",
              result: initialResult,
              sort_rule: "desc",
            },
          });
          controls.finishGenBaseRun = () => {
            send({ type: "TEXT_MESSAGE_END", messageId: "answer" });
            send({
              type: "RUN_FINISHED",
              threadId: input.threadId,
              runId: input.runId,
            });
            controller.close();
          };
        },
      });
      return new Response(stream, {
        headers: { "Content-Type": "text/event-stream" },
      });
    };
  }, result);
  await page.goto("/dingent-resource/guest/playwright-e2e/chat");
  const input = page.getByRole("textbox").last();
  await input.fill("Find human nucleotide sequences");
  await input.press("Enter");
  await expect(
    page.getByText("Found 400 sequences.", { exact: true }),
  ).toBeVisible();
  await expect(page.locator("[data-genbase-results]")).toHaveCount(0);
  await page.evaluate(() =>
    (
      window as typeof window & { finishGenBaseRun: () => void }
    ).finishGenBaseRun(),
  );
  const table = page.locator("[data-genbase-results]");
  const topPagination = table.getByTestId("results-pagination-top");
  const bottomPagination = table.getByTestId("results-pagination-bottom");
  await expect(table).toHaveCount(1);
  await expect(table.getByText("first.1", { exact: true })).toBeVisible();
  await table
    .getByRole("checkbox", { name: "Select first.1", exact: true })
    .check();
  await expect(
    bottomPagination.getByRole("button", { name: "Previous", exact: true }),
  ).toBeDisabled();
  await topPagination
    .getByRole("button", { name: "Page 4 of 4", exact: true })
    .click();
  await expect(table.getByText("page-4.1", { exact: true })).toBeVisible();
  await expect(
    bottomPagination.getByRole("button", { name: "Page 4 of 4" }),
  ).toHaveAttribute("aria-current", "page");
  await expect(table.getByText("first.1", { exact: true })).toHaveCount(0);
  await expect(
    topPagination.getByRole("button", { name: "Next", exact: true }),
  ).toBeDisabled();
  await table
    .getByRole("checkbox", { name: "Select page-4.1", exact: true })
    .check();
  await expect(table.getByText("2 selected", { exact: true })).toBeVisible();
  for (const [filetype, mode] of [
    ["gb", "single"],
    ["fasta", "single"],
    ["gb", "merged"],
    ["fasta", "merged"],
  ]) {
    await table
      .getByRole("button", { name: "Download files", exact: true })
      .click();
    await page
      .getByRole("combobox", { name: "Download format" })
      .selectOption(filetype);
    await page
      .getByRole("radio", {
        name: mode === "single" ? "Individual" : "Merged",
        exact: true,
      })
      .check();
    const fileReady = page.waitForEvent("download");
    await page.getByRole("button", { name: "Download", exact: true }).click();
    const download = await fileReady;
    expect(download.suggestedFilename()).toBe(
      `genbase-${filetype}-${mode}.zip`,
    );
    expect(await readFile((await download.path())!)).toEqual(zip);
    expect(downloadRequests.at(-1)).toEqual({
      filelocs: ["/first.gbf", "/page-4.gbf"],
      filetype,
      db_type: "Nucleotide",
      mode,
    });
    await expect(
      page.getByRole("button", { name: "Download", exact: true }),
    ).toBeEnabled();
    await page.keyboard.press("Escape");
  }
  expect(downloadRequests).toHaveLength(4);
  await bottomPagination
    .getByRole("button", { name: "Previous", exact: true })
    .click();
  await expect(table.getByText("page-3.1", { exact: true })).toBeVisible();
  await bottomPagination.getByRole("spinbutton").fill("1");
  await bottomPagination.getByRole("spinbutton").press("Enter");
  await expect(table.getByText("page-1.1", { exact: true })).toBeVisible();
  await topPagination
    .getByRole("button", { name: "Page 4 of 4", exact: true })
    .click();
  await expect(table.getByText("page-4.1", { exact: true })).toBeVisible();
  expect(requestedPages).toEqual([4, 3, 1, 4]);
  expect(
    await page.evaluate(
      () =>
        (window as typeof window & { genbaseRunCount: number }).genbaseRunCount,
    ),
  ).toBe(1);
  await page.screenshot({
    path: "test-results/genbase-pagination.png",
    fullPage: true,
  });
});
