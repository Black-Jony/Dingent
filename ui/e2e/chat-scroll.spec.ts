import { expect, test } from "@playwright/test";

test("keeps long conversation height and manual reading position stable", async ({
  page,
}) => {
  await page
    .context()
    .addCookies([
      { name: "dingent-locale", value: "en", domain: "127.0.0.1", path: "/" },
    ]);
  await page.addInitScript(() => {
    localStorage.setItem(
      "dingent_visitor_id",
      "018f4d80-0000-7000-8000-000000000001",
    );
    localStorage.setItem(
      "currentChatThreadId:playwright-e2e:018f4d80-0000-7000-8000-000000000001",
      "",
    );
  });
  await page.route(/\/chat\/agent\/.*\/connect$/, async (route) => {
    const input = route.request().postDataJSON();
    const messages = Array.from({ length: 40 }, (_, index) => [
      { id: `user-${index}`, role: "user", content: `Query ${index}` },
      {
        id: `answer-${index}`,
        role: "assistant",
        content: `Answer ${index}\n\n${Array.from({ length: (index % 4) + 3 }, (_, paragraph) => `Paragraph ${paragraph}. ${"Sequence search results and explanation. ".repeat(14)}`).join("\n\n")}`,
      },
    ]).flat();
    const events = [
      { type: "RUN_STARTED", threadId: input.threadId, runId: input.runId },
      { type: "MESSAGES_SNAPSHOT", messages },
      { type: "RUN_FINISHED", threadId: input.threadId, runId: input.runId },
    ];
    await route.fulfill({
      contentType: "text/event-stream",
      body: events
        .map((event) => `data: ${JSON.stringify(event)}\n\n`)
        .join(""),
    });
  });
  await page.goto("/dingent-resource/guest/playwright-e2e/chat");
  await expect(page.getByText("Answer 39", { exact: true })).toBeAttached();
  const content = page.getByTestId("copilot-scroll-content");
  const scroll = content.locator(
    "xpath=ancestor::*[contains(@class, 'overflow-y-auto')][1]/parent::*",
  );
  await expect
    .poll(() =>
      scroll.evaluate((element) => element.scrollHeight > element.clientHeight),
    )
    .toBe(true);
  // Allow the initial history scroll to finish before simulating user reading.
  await page.waitForTimeout(1200);
  await scroll.evaluate((element) => { element.scrollTop = element.scrollHeight; });
  await page.waitForTimeout(500);
  const initialHeight = await scroll.evaluate(
    (element) => element.scrollHeight,
  );
  await scroll.hover();
  for (let step = 0; step < 6; step++) {
    await page.mouse.wheel(0, -600);
    await page.waitForTimeout(180);
  }
  const position = await scroll.evaluate((element) => ({
    top: element.scrollTop,
    height: element.scrollHeight,
  }));
  await page.waitForTimeout(800);
  const settled = await scroll.evaluate((element) => ({
    top: element.scrollTop,
    height: element.scrollHeight,
  }));
  expect(Math.abs(settled.height - initialHeight)).toBeLessThan(3);
  expect(Math.abs(settled.top - position.top)).toBeLessThan(3);
  await page.mouse.wheel(0, 700);
  await page.waitForTimeout(300);
  const lower = await scroll.evaluate((element) => element.scrollTop);
  expect(lower).toBeGreaterThan(settled.top);
  await page.waitForTimeout(800);
  expect(
    Math.abs((await scroll.evaluate((element) => element.scrollTop)) - lower),
  ).toBeLessThan(3);
});
