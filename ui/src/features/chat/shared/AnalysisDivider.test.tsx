import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { AnalysisDivider, analysisLayout } from "./AnalysisDivider";

afterEach(() => vi.unstubAllGlobals());

it("resizes the analysis pane within both limits and cleans up on close", () => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("PointerEvent", MouseEvent);
  const { unmount } = render(
    <main data-chat-workspace style={analysisLayout}>
      <div>
        <AnalysisDivider label="EWAS Profiles" />
      </div>
    </main>,
  );
  const workspace = screen.getByRole("main");
  const divider = screen.getByRole("separator");
  const column = divider.parentElement!;
  divider.setPointerCapture = vi.fn();
  Object.defineProperty(workspace, "clientWidth", { value: 1200 });
  Object.defineProperty(column, "clientWidth", { value: 600 });
  column.getBoundingClientRect = () => new DOMRect(600, 0, 600, 800);
  divider.getBoundingClientRect = () => new DOMRect(600, 0, 10, 800);
  const width = () =>
    workspace.style.getPropertyValue("--dingent-analysis-width");
  fireEvent.keyDown(divider, { key: "ArrowLeft" });
  expect(width()).toBe("624px");
  fireEvent.pointerDown(divider, { clientX: 605 });
  fireEvent.pointerMove(divider, { clientX: 705 });
  expect(width()).toBe("500px");
  fireEvent.pointerMove(divider, { clientX: 1100 });
  expect(width()).toBe("420px");
  fireEvent.pointerMove(divider, { clientX: 20 });
  expect(width()).toBe("720px");
  expect(workspace).toHaveAttribute("data-resizing");
  unmount();
  expect(workspace).not.toHaveAttribute("data-resizing");
});
