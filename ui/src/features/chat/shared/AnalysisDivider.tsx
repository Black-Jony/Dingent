"use client";

import { useEffect, useRef } from "react";

const MIN_ANALYSIS = 420;
const MIN_CHAT = 480;

export const analysisLayout = {
  "--analysis-min": MIN_ANALYSIS + "px",
  "--chat-min": MIN_CHAT + "px",
} as React.CSSProperties;

export function AnalysisDivider({ label }: { label: string }) {
  const handle = useRef<HTMLDivElement>(null);
  const workspaceRef = useRef<HTMLElement | null>(null);
  const drag = useRef<{ id: number; offset: number } | null>(null);

  useEffect(() => {
    const element = handle.current!;
    const column = element.parentElement!;
    const workspace = column.closest<HTMLElement>("[data-chat-workspace]")!;
    workspaceRef.current = workspace;
    const observer = new ResizeObserver(() => {
      if (!column.clientWidth) return;
      element.setAttribute("aria-valuenow", String(column.clientWidth));
      element.setAttribute("aria-valuemin", String(MIN_ANALYSIS));
      element.setAttribute(
        "aria-valuemax",
        String(Math.max(MIN_ANALYSIS, workspace.clientWidth - MIN_CHAT)),
      );
    });
    observer.observe(column);
    observer.observe(workspace);
    return () => {
      observer.disconnect();
      workspace.removeAttribute("data-resizing");
    };
  }, []);

  function resize(width: number) {
    const workspace = workspaceRef.current!;
    const bounded = Math.max(
      MIN_ANALYSIS,
      Math.min(width, workspace.clientWidth - MIN_CHAT),
    );
    workspace.style.setProperty("--dingent-analysis-width", bounded + "px");
  }

  return (
    <div
      ref={handle}
      role="separator"
      aria-label={label}
      aria-orientation="vertical"
      tabIndex={0}
      className="group absolute inset-y-0 left-0 z-10 hidden w-2.5 touch-none cursor-col-resize items-center justify-center outline-none hover:bg-primary/10 focus-visible:bg-primary/15 active:bg-primary/15 xl:flex"
      onPointerDown={(event) => {
        if (event.button !== 0 || drag.current) return;
        const element = event.currentTarget;
        element.setPointerCapture(event.pointerId);
        drag.current = {
          id: event.pointerId,
          offset: event.clientX - element.getBoundingClientRect().left,
        };
        workspaceRef.current!.setAttribute("data-resizing", "");
      }}
      onPointerMove={(event) => {
        const active = drag.current;
        if (!active || active.id !== event.pointerId) return;
        const right =
          event.currentTarget.parentElement!.getBoundingClientRect().right;
        resize(right - event.clientX + active.offset);
      }}
      onLostPointerCapture={(event) => {
        if (drag.current?.id !== event.pointerId) return;
        drag.current = null;
        workspaceRef.current!.removeAttribute("data-resizing");
      }}
      onKeyDown={(event) => {
        const width = event.currentTarget.parentElement!.clientWidth;
        if (event.key === "ArrowLeft") resize(width + 24);
        else if (event.key === "ArrowRight") resize(width - 24);
        else return;
        event.preventDefault();
      }}
    >
      <span className="h-10 w-1 rounded-full bg-muted-foreground/40 group-hover:bg-primary group-focus-visible:bg-primary group-active:bg-primary" />
    </div>
  );
}
