import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { ReactNode } from "react";
import type { RunAgentInput } from "@ag-ui/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ChatPage } from "./ChatPage";
import type { ExecutionTraceData } from "./ThinkingAccordion";
import { HistoryLoadingContext } from "./HistoryAwareChatView";

const updateThreadTitle = vi.fn();
const addMessage = vi.fn();
const runAgent = vi.fn().mockResolvedValue(undefined);
const stopAgent = vi.fn();
const detachActiveRun = vi.fn().mockResolvedValue(undefined);
const replace = vi.fn();
const closeArtifact = vi.fn();
const createThread = vi.fn(() => {
  activeThreadId = "new-guest-thread";
});
const setActiveWorkflowId = vi.fn((id: string) => {
  workflowName = id;
});
const chatButtons = () =>
  within(screen.getByTestId("copilot-view")).getAllByRole("button");
let sidebarAttachments:
  | {
      enabled: boolean;
      accept?: string;
      maxSize?: number;
      onUploadFailed?: (error: { message: string }) => void;
    }
  | undefined;
let activeThreadId = "thread-1";
let workflowName = "workflow-agent";
let translationRevision = 0;
let copilotIsRunning = false;
let historyIsLoading = false;
let currentSearchParams = new URLSearchParams();
let agentSubscriber: {
  onRunInitialized?: (params: { input: RunAgentInput }) => undefined;
  onToolCallStartEvent?: (input: { event: any }) => undefined;
  onActivitySnapshotEvent?: (input: { event: any }) => undefined;
  onRunFinalized?: (params?: { input: RunAgentInput }) => undefined;
  onRunFailed?: (params?: { input: RunAgentInput }) => undefined;
  onEvent: (params: { event: any; input?: RunAgentInput }) => undefined;
} | null = null;
type ToolCallRenderer = (input: {
  status: string;
  args: Record<string, unknown>;
  result?: unknown;
}) => ReactNode;
let toolCallRenderer: ToolCallRenderer | null = null;
let renderedTrace: ExecutionTraceData | undefined;
let stopCurrentRunHandler: (() => Promise<void>) | undefined;
const subscribe = vi.fn((subscriber) => {
  agentSubscriber = subscriber;
  return { unsubscribe: vi.fn() };
});

const defaultAgentMessages = [
  { id: "user-1", role: "user", content: "Run the tool" },
  {
    id: "activity-1",
    role: "activity",
    activityType: "a2ui-surface",
    content: { type: "table", label: "tool table" },
  },
  { id: "assistant-1", role: "assistant", content: "Done" },
  {
    id: "activity-2",
    role: "activity",
    activityType: "a2ui-surface",
    content: { type: "todo_list", label: "tool todos" },
  },
];
let agentMessages = [...defaultAgentMessages];
const mockedAgent = {
  isRunning: false,
  get messages() {
    return agentMessages;
  },
  subscribe,
  addMessage,
  threadId: "thread-1",
  detachActiveRun,
};

vi.mock("next-intl", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next-intl")>();
  const messages = (await import("../../../../messages/en.json")).default;
  const translate = actual.createTranslator({
    locale: "en",
    messages,
    namespace: "Chat",
  });
  const alternateTranslate = actual.createTranslator({
    locale: "en",
    messages,
    namespace: "Chat",
  });
  const commonTranslate = actual.createTranslator({
    locale: "en",
    messages,
    namespace: "Common",
  });
  // Keep the translator stable, as next-intl does between locale changes.
  return {
    ...actual,
    useLocale: () => "en",
    useTranslations: (namespace: string) =>
      namespace === "Common"
        ? commonTranslate
        : translationRevision
          ? alternateTranslate
          : translate,
  };
});

vi.mock("next/navigation", () => ({
  useParams: () => ({ slug: "workspace-slug" }),
  usePathname: () => "/guest/workspace-slug/chat",
  useRouter: () => ({ replace }),
  useSearchParams: () => currentSearchParams,
}));

vi.mock("@copilotkit/react-core/v2", async () => {
  const { memo } = await import("react");
  // CopilotKit memoizes slots when messages and run props have not changed.
  const MemoizedMessageSlot = memo(
    ({
      component: Component,
      ...props
    }: {
      component: React.ComponentType<{
        messages: typeof agentMessages;
        isRunning: boolean;
      }>;
      messages: typeof agentMessages;
      isRunning: boolean;
    }) => <Component {...props} />,
  );
  return {
    CopilotChatView: () => null,
    useAgent: () => ({
      agent: mockedAgent,
    }),
    useCopilotKit: () => ({ copilotkit: { runAgent, stopAgent } }),
    useRenderActivityMessage: () => ({
      renderActivityMessage: (message: {
        id: string;
        content?: { label?: string };
      }) => (
        <div data-testid="activity-message">
          {message.id}:{message.content?.label}
        </div>
      ),
    }),
    CopilotChat: ({
      agentId,
      threadId,
      attachments,
      messageView: MessageView,
      onStop,
    }: {
      agentId?: string;
      threadId?: string;
      attachments?: typeof sidebarAttachments;
      messageView?: React.ComponentType<{
        messages: typeof agentMessages;
        isRunning: boolean;
      }>;
      onStop?: () => Promise<void>;
    }) => {
      sidebarAttachments = attachments;
      stopCurrentRunHandler = onStop;
      return (
        <div data-testid="copilot-view">
          <div data-testid="copilot-chat">
            {agentId}:{threadId}
          </div>
          <HistoryLoadingContext.Provider value={historyIsLoading}>
            {MessageView && (
              <MemoizedMessageSlot
                component={MessageView}
                messages={agentMessages}
                isRunning={copilotIsRunning}
              />
            )}
          </HistoryLoadingContext.Provider>
        </div>
      );
    },
  };
});

vi.mock("@copilotkit/react-core", () => ({
  useRenderToolCall: (config: { name: string; render: ToolCallRenderer }) => {
    if (config.name === "write_todos") toolCallRenderer = config.render;
  },
}));

vi.mock("@/providers/ThreadProvider", () => ({
  useThreadContext: () => ({ activeThreadId, createThread, updateThreadTitle }),
}));

vi.mock("@/components/ui/sidebar", () => ({
  SidebarTrigger: () => null,
}));

vi.mock("@/components/common/language-switch", () => ({
  LanguageSwitch: () => null,
}));

vi.mock("./AnalysisWorkspace", () => ({
  AnalysisWorkspaceProvider: ({ children }: { children: ReactNode }) => (
    <>{children}</>
  ),
  AnalysisWorkspaceSlot: () => <div data-testid="analysis-workspace-slot" />,
  useAnalysisWorkspace: () => ({ artifact: null, closeArtifact }),
}));

vi.mock("@/features/workflows/hooks", () => ({
  useActiveWorkflow: () => ({
    id: workflowName,
    setActiveId: setActiveWorkflowId,
    workflow: { name: workflowName },
  }),
  useWorkflowsList: () => ({
    data: [
      { id: workflowName, name: workflowName },
      { id: "BigSearch", name: "BigSearch" },
    ],
    isLoading: false,
  }),
  useApplyWorkflowFromUrl: vi.fn(),
}));

vi.mock("@/lib/api/client", () => ({
  getClientApi: () => ({
    forWorkspace: () => ({ workflows: {} }),
  }),
}));

vi.mock("./DingentChatMessageView", () => {
  const MockMessageView = ({
    messages,
    isRunning,
  }: {
    messages?: Array<{
      id: string;
      role?: string;
      content?: unknown;
    }>;
    isRunning?: boolean;
  }) => {
    renderedTrace = messages?.find((message) =>
      message.id.startsWith("dingent-run-progress-"),
    ) as ExecutionTraceData | undefined;
    return (
      <div data-testid="message-view">
        {messages?.map((message) => (
          <div key={message.id}>
            {message.role === "activity"
              ? message.id +
                ":" +
                ((message.content as { label?: string })?.label ?? "")
              : String(message.content ?? "")}
          </div>
        ))}
        {isRunning && <div data-testid="running-indicator" />}
      </div>
    );
  };
  MockMessageView.Cursor = function MockCursor() {
    return null;
  };
  MockMessageView.displayName = "MockMessageView";

  return { DingentChatMessageView: MockMessageView };
});

describe("ChatPage", () => {
  it("shows history loading instead of starter questions or a running indicator", () => {
    historyIsLoading = true;
    copilotIsRunning = true;
    agentMessages = [];
    const { rerender } = render(<ChatPage />);
    expect(screen.getByRole("status")).toHaveTextContent("Loading...");
    expect(
      screen.queryByText("How can I help you today?"),
    ).not.toBeInTheDocument();
    expect(screen.queryByTestId("running-indicator")).not.toBeInTheDocument();
    historyIsLoading = false;
    copilotIsRunning = false;
    agentMessages = [...defaultAgentMessages];
    rerender(<ChatPage />);
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(screen.getByTestId("message-view")).toHaveTextContent("Done");
  });
  it("does not duplicate real reasoning when a final snapshot contains the same text", () => {
    const { rerender } = render(<ChatPage />);
    act(() => {
      agentSubscriber?.onEvent({ event: { type: "RUN_STARTED" } });
      agentSubscriber?.onEvent({
        event: {
          type: "THINKING_TEXT_MESSAGE_CONTENT",
          delta: "Check the evidence.",
        },
      });
    });
    agentMessages = [
      { id: "user-1", role: "user", content: "Run the tool" },
      {
        id: "assistant-final",
        role: "assistant",
        content: "<thinking>Check the evidence.</thinking>Final answer",
      },
    ];
    rerender(<ChatPage />);
    act(() => agentSubscriber?.onEvent({ event: { type: "RUN_FINISHED" } }));
    const text = screen.getByTestId("message-view").textContent || "";
    expect(text.match(/Check the evidence\./g)).toHaveLength(1);
    expect(text).toContain("Final answer");
    expect(agentMessages[1].content).toContain("<thinking>");
  });

  it("does not put any tool or activity text into the model's reasoning", () => {
    render(<ChatPage />);
    act(() => {
      agentSubscriber?.onEvent({ event: { type: "RUN_STARTED" } });
      agentSubscriber?.onEvent({
        event: {
          type: "THINKING_TEXT_MESSAGE_CONTENT",
          delta: "Only the model's own text.",
        },
      });
      agentSubscriber?.onToolCallStartEvent?.({
        event: { toolCallId: "lookup", toolCallName: "lookup_records" },
      });
      agentSubscriber?.onActivitySnapshotEvent?.({
        event: {
          messageId: "lookup:activity",
          content: { title: "Retrieved records" },
        },
      });
    });
    expect(screen.getByTestId("message-view")).toHaveTextContent(
      "<thinking>Only the model's own text.</thinking>",
    );
    expect(renderedTrace?.executionSteps).toMatchObject([
      {
        id: "lookup",
        label: "lookup records",
        detail: "Retrieved records",
        status: "complete",
      },
    ]);
  });

  it("freezes duration on a terminal event and clears it for the next conversation", () => {
    const clock = vi.spyOn(Date, "now");
    try {
      clock.mockReturnValue(10000);
      const { rerender } = render(<ChatPage />);
      act(() => {
        agentSubscriber?.onEvent({ event: { type: "RUN_STARTED" } });
        agentSubscriber?.onEvent({
          event: { type: "THINKING_TEXT_MESSAGE_CONTENT", delta: "Reasoning" },
        });
      });
      clock.mockReturnValue(14500);
      act(() => agentSubscriber?.onEvent({ event: { type: "RUN_FINISHED" } }));
      expect(renderedTrace?.executionDurationMs).toBe(4500);
      clock.mockReturnValue(20000);
      act(() => agentSubscriber?.onRunFinalized?.());
      expect(renderedTrace?.executionDurationMs).toBe(4500);
      activeThreadId = "next-thread";
      agentMessages = [];
      rerender(<ChatPage />);
      expect(renderedTrace).toBeUndefined();
    } finally {
      clock.mockRestore();
    }
  });
  afterEach(() => {
    historyIsLoading = false;
    window.localStorage.removeItem("dingent.debugActivitySnapshot");
    activeThreadId = "thread-1";
    workflowName = "workflow-agent";
    translationRevision = 0;
    mockedAgent.threadId = "thread-1";
    copilotIsRunning = false;
    agentMessages = [...defaultAgentMessages];
    agentSubscriber = null;
    currentSearchParams = new URLSearchParams();
    addMessage.mockClear();
    runAgent.mockClear();
    stopAgent.mockClear();
    detachActiveRun.mockClear();
    stopCurrentRunHandler = undefined;
    replace.mockClear();
    closeArtifact.mockClear();
    createThread.mockClear();
    setActiveWorkflowId.mockClear();
    subscribe.mockClear();
    sidebarAttachments = undefined;
    toolCallRenderer = null;
    renderedTrace = undefined;
  });

  it("enables image attachments for file selection, drop, and clipboard paste", () => {
    render(<ChatPage />);

    expect(sidebarAttachments).toMatchObject({
      enabled: true,
      accept: "image/png,image/jpeg,image/webp",
      maxSize: 5 * 1024 * 1024,
    });
    expect(sidebarAttachments?.onUploadFailed).toEqual(expect.any(Function));
  });

  it("keeps distinct real calls but hides internal planning in the structured trace", () => {
    render(<ChatPage />);
    act(() => {
      agentSubscriber?.onEvent({
        event: { type: "RUN_STARTED", runId: "trace-run" },
      });
      for (const id of ["call-1", "call-1", "call-2"])
        agentSubscriber?.onToolCallStartEvent?.({
          event: { toolCallId: id, toolCallName: "search_records" },
        });
      agentSubscriber?.onToolCallStartEvent?.({
        event: { toolCallId: "plan-call", toolCallName: "write_todos" },
      });
      agentSubscriber?.onEvent({
        event: { type: "TOOL_CALL_RESULT", toolCallId: "call-1" },
      });
    });
    expect(renderedTrace?.executionSteps).toMatchObject([
      { id: "call-1", toolName: "search_records", status: "complete" },
      { id: "call-2", toolName: "search_records", status: "running" },
    ]);
    expect(renderedTrace?.executionSteps).toHaveLength(2);
    expect(screen.getByTestId("message-view")).not.toHaveTextContent(
      "write todos",
    );
    act(() => {
      agentSubscriber?.onEvent({
        event: { type: "RUN_ERROR", runId: "trace-run" },
      });
    });
    expect(renderedTrace?.executionFailed).toBe(true);
    expect(screen.queryByTestId("running-indicator")).not.toBeInTheDocument();
  });

  it("clears structured execution state when a new conversation is opened", () => {
    const { rerender } = render(<ChatPage />);
    act(() => {
      agentSubscriber?.onEvent({
        event: { type: "RUN_STARTED", runId: "trace-run" },
      });
      agentSubscriber?.onToolCallStartEvent?.({
        event: { toolCallId: "call-1", toolCallName: "search_records" },
      });
    });
    expect(renderedTrace?.executionSteps).toHaveLength(1);
    agentMessages = [];
    activeThreadId = "new-trace-thread";
    rerender(<ChatPage />);
    expect(renderedTrace).toBeUndefined();
    expect(chatButtons()).toHaveLength(3);
  });

  it("refreshes completed tool traces through a memoized message slot", () => {
    copilotIsRunning = true;
    render(<ChatPage />);
    act(() => {
      agentSubscriber?.onEvent({
        event: { type: "RUN_STARTED", runId: "cached-run" },
      });
      agentSubscriber?.onToolCallStartEvent?.({
        event: {
          toolCallId: "cached-tool",
          toolCallName: "direct_index_status",
        },
      });
    });
    expect(renderedTrace?.executionSteps).toHaveLength(1);
    expect(screen.getByTestId("running-indicator")).toBeInTheDocument();
    act(() => {
      agentSubscriber?.onEvent({
        event: { type: "TOOL_CALL_RESULT", toolCallId: "cached-tool" },
      });
      agentSubscriber?.onEvent({
        event: { type: "RUN_FINISHED", runId: "cached-run" },
      });
    });
    expect(renderedTrace?.executionSteps?.[0].status).toBe("complete");
    expect(screen.queryByTestId("running-indicator")).not.toBeInTheDocument();
  });

  it("waits immediately on submission after history, before any server event, including follow-ups", () => {
    render(<ChatPage />);
    const input: RunAgentInput = {
      threadId: "thread-1",
      runId: "first-submission",
      messages: [{ id: "question", role: "user", content: "Hello" }],
      state: {},
      tools: [],
      context: [],
      forwardedProps: {},
    };
    act(() => agentSubscriber?.onRunFinalized?.());
    expect(screen.queryByTestId("running-indicator")).not.toBeInTheDocument();
    act(() => agentSubscriber?.onRunInitialized?.({ input }));
    expect(screen.getByTestId("running-indicator")).toBeInTheDocument();
    expect(renderedTrace).toBeUndefined();
    act(() => agentSubscriber?.onRunFinalized?.({ input }));
    expect(screen.queryByTestId("running-indicator")).not.toBeInTheDocument();

    const followUp = { ...input, runId: "follow-up" };
    act(() => agentSubscriber?.onRunInitialized?.({ input: followUp }));
    expect(screen.getByTestId("running-indicator")).toBeInTheDocument();
    act(() => {
      agentSubscriber?.onRunFinalized?.({ input });
      agentSubscriber?.onRunFailed?.({ input });
      agentSubscriber?.onEvent({ event: { type: "RUN_FINISHED" }, input });
    });
    expect(screen.getByTestId("running-indicator")).toBeInTheDocument();
    act(() => agentSubscriber?.onRunFailed?.({ input: followUp }));
    expect(screen.queryByTestId("running-indicator")).not.toBeInTheDocument();
  });

  it("does not start waiting for history initialization or a different conversation", () => {
    render(<ChatPage />);
    const input: RunAgentInput = {
      threadId: "thread-1",
      runId: "history",
      messages: [],
      state: {},
      tools: [],
      context: [],
      forwardedProps: {},
    };
    act(() => agentSubscriber?.onRunInitialized?.({ input }));
    expect(screen.queryByTestId("running-indicator")).not.toBeInTheDocument();
    act(() =>
      agentSubscriber?.onRunInitialized?.({
        input: {
          ...input,
          threadId: "other-thread",
          messages: [{ id: "other", role: "user", content: "Not here" }],
        },
      }),
    );
    expect(screen.queryByTestId("running-indicator")).not.toBeInTheDocument();
  });

  it("settles execution state when the stream finalizes without a terminal event", () => {
    copilotIsRunning = true;
    render(<ChatPage />);
    act(() => {
      agentSubscriber?.onEvent({
        event: { type: "RUN_STARTED", runId: "closed-stream" },
      });
      agentSubscriber?.onToolCallStartEvent?.({
        event: { toolCallId: "stream-tool", toolCallName: "search_records" },
      });
    });
    act(() => agentSubscriber?.onRunFinalized?.());
    expect(screen.queryByTestId("running-indicator")).not.toBeInTheDocument();
    expect(renderedTrace?.executionSteps?.[0].status).toBe("running");
  });

  it("marks failed streams without leaving a running indicator", () => {
    copilotIsRunning = true;
    render(<ChatPage />);
    act(() => {
      agentSubscriber?.onEvent({
        event: { type: "RUN_STARTED", runId: "failed-stream" },
      });
    });
    act(() => {
      agentSubscriber?.onRunFailed?.();
      agentSubscriber?.onRunFinalized?.();
    });
    expect(renderedTrace?.executionFailed).toBe(true);
    expect(screen.queryByTestId("running-indicator")).not.toBeInTheDocument();
  });

  it("ignores late events and finalizers from a disposed conversation subscription", () => {
    copilotIsRunning = true;
    const { rerender } = render(<ChatPage />);
    const oldSubscriber = agentSubscriber!;
    activeThreadId = "thread-2";
    rerender(<ChatPage />);
    act(() => {
      agentSubscriber?.onEvent({
        event: { type: "RUN_STARTED", runId: "new-run" },
      });
      agentSubscriber?.onToolCallStartEvent?.({
        event: { toolCallId: "new-call", toolCallName: "current_tool" },
      });
    });
    act(() => {
      oldSubscriber.onEvent({
        event: { type: "RUN_STARTED", runId: "old-run" },
      });
      oldSubscriber.onToolCallStartEvent?.({
        event: { toolCallId: "old-call", toolCallName: "old_tool" },
      });
      oldSubscriber.onActivitySnapshotEvent?.({
        event: { messageId: "old-activity", content: { label: "Old result" } },
      });
      oldSubscriber.onEvent({ event: { type: "RUN_ERROR", runId: "old-run" } });
      oldSubscriber.onRunFailed?.();
      oldSubscriber.onRunFinalized?.();
    });
    expect(renderedTrace?.executionSteps).toMatchObject([
      { id: "new-call", toolName: "current_tool" },
    ]);
    expect(renderedTrace?.executionSteps).toHaveLength(1);
    expect(renderedTrace?.executionFailed).toBe(false);
    expect(screen.getByTestId("running-indicator")).toBeInTheDocument();
    expect(screen.getByTestId("message-view")).not.toHaveTextContent(
      "Old result",
    );
  });

  it("resets execution state and ignores the old workflow when workflows change", () => {
    const { rerender } = render(<ChatPage />);
    act(() => {
      agentSubscriber?.onEvent({
        event: { type: "RUN_STARTED", runId: "old-workflow-run" },
      });
      agentSubscriber?.onToolCallStartEvent?.({
        event: {
          toolCallId: "old-workflow-call",
          toolCallName: "old_workflow_tool",
        },
      });
    });
    const oldSubscriber = agentSubscriber!;
    workflowName = "new-workflow-agent";
    rerender(<ChatPage />);
    act(() => {
      oldSubscriber.onToolCallStartEvent?.({
        event: {
          toolCallId: "late-workflow-call",
          toolCallName: "late_workflow_tool",
        },
      });
      oldSubscriber.onRunFailed?.();
      oldSubscriber.onRunFinalized?.();
    });
    expect(renderedTrace).toBeUndefined();
    expect(screen.queryByTestId("running-indicator")).not.toBeInTheDocument();
    expect(screen.getByTestId("message-view")).not.toHaveTextContent(
      "old workflow tool",
    );
    expect(screen.getByTestId("message-view")).not.toHaveTextContent(
      "late workflow tool",
    );
  });

  it("keeps the active event subscription when the interface translator changes", () => {
    const { rerender } = render(<ChatPage />);
    act(() => {
      agentSubscriber?.onEvent({
        event: { type: "RUN_STARTED", runId: "locale-run" },
      });
      agentSubscriber?.onToolCallStartEvent?.({
        event: { toolCallId: "locale-call", toolCallName: "search_records" },
      });
    });
    const currentSubscriber = agentSubscriber!;
    subscribe.mockClear();
    translationRevision = 1;
    rerender(<ChatPage />);
    expect(subscribe).not.toHaveBeenCalled();
    act(() => {
      currentSubscriber.onEvent({
        event: { type: "TOOL_CALL_RESULT", toolCallId: "locale-call" },
      });
      currentSubscriber.onEvent({
        event: { type: "RUN_FINISHED", runId: "locale-run" },
      });
    });
    expect(renderedTrace?.executionSteps?.[0].status).toBe("complete");
    expect(screen.queryByTestId("running-indicator")).not.toBeInTheDocument();
  });

  it("detaches a stopped stream locally and resets the stopped flag for the next question", async () => {
    copilotIsRunning = true;
    render(<ChatPage />);
    act(() => {
      agentSubscriber?.onEvent({
        event: { type: "RUN_STARTED", runId: "stopped-run" },
      });
      agentSubscriber?.onToolCallStartEvent?.({
        event: { toolCallId: "stopped-call", toolCallName: "search_records" },
      });
    });
    await act(async () => stopCurrentRunHandler?.());
    expect(stopAgent).toHaveBeenCalledWith({ agent: mockedAgent });
    expect(detachActiveRun).toHaveBeenCalledTimes(1);
    expect(renderedTrace?.executionStopped).toBe(true);
    expect(screen.queryByTestId("running-indicator")).not.toBeInTheDocument();
    act(() => {
      agentSubscriber?.onEvent({
        event: { type: "RUN_STARTED", runId: "next-run" },
      });
    });
    expect(renderedTrace).toBeUndefined();
    expect(screen.getByTestId("running-indicator")).toBeInTheDocument();
  });

  it("does not render repeated plan acknowledgments without a task list", () => {
    render(<ChatPage />);
    const renderer = toolCallRenderer!;
    render(
      <>
        {Array.from({ length: 4 }, (_, index) => (
          <div key={index}>
            {renderer({
              status: "complete",
              args: {},
              result: "Updated todo list",
            })}
          </div>
        ))}
      </>,
    );
    expect(screen.queryByText("Plan updated.")).not.toBeInTheDocument();
    expect(screen.queryByText("Execution Plan")).not.toBeInTheDocument();
  });

  it("hides populated plan arguments and their text acknowledgment", () => {
    render(<ChatPage />);
    const plan = toolCallRenderer!({
      status: "complete",
      args: {
        todos: [{ content: "Check databases", status: "in_progress" }],
      },
      result: "Updated todo list to [{'content': 'Check databases'}]",
    });
    expect(plan).toBeNull();
    render(<>{plan}</>);
    expect(screen.queryByText("Execution Plan")).not.toBeInTheDocument();
    expect(screen.queryByText("Check databases")).not.toBeInTheDocument();
    expect(screen.queryByText("Plan updated.")).not.toBeInTheDocument();
  });

  it("hides structured plans while streaming and when replaying completed results", () => {
    render(<ChatPage />);
    const renderer = toolCallRenderer!;
    for (const status of ["inProgress", "executing", "complete"]) {
      expect(
        renderer({
          status,
          args: {
            todos: [{ content: "Current task", status: "in_progress" }],
          },
          result: JSON.stringify({
            todos: [{ content: "Finished search", status: "completed" }],
          }),
        }),
      ).toBeNull();
      expect(
        renderer({
          status,
          args: {},
          result: {
            todos: [{ content: "Finished search", status: "completed" }],
          },
        }),
      ).toBeNull();
    }
    expect(screen.queryByText("Execution Plan")).not.toBeInTheDocument();
    expect(screen.queryByText("Working...")).not.toBeInTheDocument();
  });

  it("keeps empty or malformed plans hidden", () => {
    render(<ChatPage />);
    render(
      <>
        {toolCallRenderer!({
          status: "complete",
          args: {
            todos: [{ content: "Old task", status: "pending" }],
          },
          result: { todos: [] },
        })}
        {toolCallRenderer!({
          status: "complete",
          args: { todos: [null] },
          result: { todos: ["bad"] },
        })}
        {toolCallRenderer!({
          status: "executing",
          args: {},
          result: undefined,
        })}
      </>,
    );
    expect(screen.queryByText("Execution Plan")).not.toBeInTheDocument();
    expect(screen.queryByText("Old task")).not.toBeInTheDocument();
  });

  it("closes the analysis workspace when the active thread changes", () => {
    const { rerender } = render(<ChatPage />);
    closeArtifact.mockClear();

    activeThreadId = "thread-2";
    rerender(<ChatPage />);

    expect(closeArtifact).toHaveBeenCalledTimes(1);
  });

  it("keeps frontend activity messages in the assistant conversation stream", () => {
    render(<ChatPage />);

    expect(screen.getByTestId("copilot-chat")).toHaveTextContent(
      "workflow-agent:thread-1",
    );
    expect(screen.getByText("activity-1:tool table")).toBeInTheDocument();
    expect(screen.getByText("activity-2:tool todos")).toBeInTheDocument();
    expect(screen.queryByText("user-1:")).not.toBeInTheDocument();
    expect(screen.queryByText("assistant-1:")).not.toBeInTheDocument();
  });

  it("renders activity snapshot events before the final messages snapshot", () => {
    render(<ChatPage />);

    act(() => {
      agentSubscriber?.onActivitySnapshotEvent?.({
        event: {
          type: "ACTIVITY_SNAPSHOT",
          messageId: "activity-live",
          activityType: "a2ui-surface",
          content: { label: "live table" },
        },
      });
    });

    expect(screen.getByText("activity-live:live table")).toBeInTheDocument();
    const messageText = screen.getByTestId("message-view").textContent || "";
    expect(messageText.indexOf("activity-live:live table")).toBeLessThan(
      messageText.indexOf("Done"),
    );
  });

  it("hides multi-task plans without hiding the answer or other tool results", () => {
    render(<ChatPage />);

    expect(toolCallRenderer).not.toBeNull();
    render(
      <>
        {toolCallRenderer?.({
          status: "complete",
          args: {},
          result: {
            todos: [
              { content: "Fetch records", status: "completed" },
              { content: "Analyze results", status: "in_progress" },
            ],
          },
        })}
      </>,
    );

    expect(screen.queryByText("Execution Plan")).not.toBeInTheDocument();
    expect(screen.queryByText("Fetch records")).not.toBeInTheDocument();
    expect(screen.queryByText("Analyze results")).not.toBeInTheDocument();
    expect(screen.getByTestId("message-view")).toHaveTextContent("Done");
    expect(screen.getByTestId("message-view")).toHaveTextContent("tool table");
  });

  it("ignores obsolete debug flags when displaying an activity", () => {
    window.localStorage.setItem("dingent.debugActivitySnapshot", "throw");
    render(<ChatPage />);

    expect(() =>
      act(() => {
        agentSubscriber?.onActivitySnapshotEvent?.({
          event: {
            type: "ACTIVITY_SNAPSHOT",
            messageId: "activity-live",
            activityType: "a2ui-surface",
            content: { label: "live table" },
          },
        });
      }),
    ).not.toThrow();
    expect(screen.getByTestId("message-view")).toHaveTextContent("live table");
  });

  it("logs aggregated chat response timings when a run completes", () => {
    const consoleInfo = vi
      .spyOn(console, "info")
      .mockImplementation(() => undefined);
    const performanceNow = vi
      .spyOn(performance, "now")
      .mockImplementation(() => 100);
    render(<ChatPage />);

    act(() => {
      agentSubscriber?.onEvent({
        event: { type: "RUN_STARTED", runId: "run-1" },
      });
      agentSubscriber?.onEvent({
        event: { type: "THINKING_TEXT_MESSAGE_CONTENT", delta: "thinking" },
      });
      agentSubscriber?.onEvent({
        event: { type: "TEXT_MESSAGE_CONTENT", delta: "hello" },
      });
      agentSubscriber?.onToolCallStartEvent?.({
        event: {
          type: "TOOL_CALL_START",
          toolCallId: "tool-call-1",
          toolCallName: "generate_gwas_sankey",
        },
      });
      agentSubscriber?.onActivitySnapshotEvent?.({
        event: {
          type: "ACTIVITY_SNAPSHOT",
          messageId: "activity-live",
          content: { label: "live table" },
        },
      });
      agentSubscriber?.onEvent({
        event: { type: "RUN_FINISHED", runId: "run-1" },
      });
    });

    expect(consoleInfo).toHaveBeenCalledWith(
      "[Dingent] chat response timings",
      expect.objectContaining({
        runId: "run-1",
        terminalEvent: "RUN_FINISHED",
        timeToFirstTokenMs: expect.any(Number),
        totalDurationMs: expect.any(Number),
        textDeltaCount: 1,
        textCharCount: 5,
        thinkingDeltaCount: 1,
        thinkingCharCount: 8,
        activityCount: 1,
        toolCallCount: 1,
      }),
    );
    const messageText = screen.getByTestId("message-view").textContent || "";
    expect(messageText).toContain("<thinking>thinking</thinking>");
    expect(messageText).not.toContain("Using tool:");
    expect(renderedTrace?.executionSteps?.[0].label).toBe(
      "generate gwas sankey",
    );
    expect(messageText.indexOf("<thinking>")).toBeLessThan(
      messageText.indexOf("activity-live:live table"),
    );

    consoleInfo.mockRestore();
    performanceNow.mockRestore();
  });

  it("labels an A2UI activity result with its originating tool", () => {
    render(<ChatPage />);

    act(() => {
      agentSubscriber?.onEvent({
        event: { type: "RUN_STARTED", runId: "run-databases" },
      });
      agentSubscriber?.onToolCallStartEvent?.({
        event: {
          type: "TOOL_CALL_START",
          toolCallId: "call-databases",
          toolCallName: "list_annotation_databases",
        },
      });
      agentSubscriber?.onActivitySnapshotEvent?.({
        event: {
          type: "ACTIVITY_SNAPSHOT",
          messageId: "call-databases:activity",
          activityType: "a2ui-surface",
          content: [{ surfaceId: "call-databases-0", a2ui_operations: [] }],
        },
      });
    });

    const messageText = screen.getByTestId("message-view").textContent || "";
    expect(renderedTrace?.executionSteps).toMatchObject([
      {
        id: "call-databases",
        label: "list annotation databases",
        status: "complete",
      },
    ]);
    expect(messageText).not.toContain("Using tool:");
    expect(messageText).not.toContain("Received result:");
    expect(messageText).not.toContain("Received result: a2ui-surface");
  });

  it("shows one result step for multiple A2UI surfaces from one tool", () => {
    render(<ChatPage />);

    act(() => {
      agentSubscriber?.onEvent({
        event: { type: "RUN_STARTED", runId: "run-tables" },
      });
      agentSubscriber?.onToolCallStartEvent?.({
        event: {
          type: "TOOL_CALL_START",
          toolCallId: "call-tables",
          toolCallName: "query_database_record",
        },
      });
      for (let index = 0; index < 4; index += 1) {
        agentSubscriber?.onActivitySnapshotEvent?.({
          event: {
            type: "ACTIVITY_SNAPSHOT",
            messageId: `call-tables:activity:${index}`,
            activityType: "a2ui-surface",
            content: { surfaceId: `table-${index}`, a2ui_operations: [] },
          },
        });
      }
    });

    const messageText = screen.getByTestId("message-view").textContent || "";
    expect(renderedTrace?.executionSteps).toHaveLength(1);
    expect(renderedTrace?.executionSteps?.[0]).toMatchObject({
      label: "query database record",
      status: "complete",
    });
    expect(messageText).not.toContain("Received result: a2ui-surface");
    for (let index = 0; index < 4; index += 1) {
      expect(messageText).toContain(`call-tables:activity:${index}:`);
    }
  });

  it("does not expose A2UI protocol names as execution steps", () => {
    render(<ChatPage />);

    act(() => {
      agentSubscriber?.onEvent({
        event: { type: "RUN_STARTED", runId: "run-unnamed" },
      });
      agentSubscriber?.onActivitySnapshotEvent?.({
        event: {
          type: "ACTIVITY_SNAPSHOT",
          messageId: "unassociated-activity",
          activityType: "a2ui-surface",
          content: { a2ui_operations: [] },
        },
      });
    });

    const messageText = screen.getByTestId("message-view").textContent || "";
    expect(messageText).not.toContain("Received result: a2ui-surface");
    expect(messageText).toContain("unassociated-activity:");
  });

  it("never inserts an empty thinking panel for a tool-free run", () => {
    render(<ChatPage />);

    act(() => {
      agentSubscriber?.onEvent({
        event: { type: "RUN_STARTED", runId: "run-without-details" },
      });
    });
    expect(screen.getByTestId("message-view")).not.toHaveTextContent(
      "<thinking></thinking>",
    );
    expect(screen.getByTestId("message-view")).not.toHaveTextContent(
      "Initializing",
    );

    act(() => {
      agentSubscriber?.onEvent({
        event: { type: "RUN_FINISHED", runId: "run-without-details" },
      });
    });
    expect(screen.getByTestId("message-view")).not.toHaveTextContent(
      "<thinking></thinking>",
    );
  });

  it("clears Working after a terminal event even if CopilotKit still reports running", () => {
    copilotIsRunning = true;
    render(<ChatPage />);

    act(() => {
      agentSubscriber?.onEvent({
        event: { type: "RUN_STARTED", runId: "run-1" },
      });
    });
    expect(screen.getByTestId("running-indicator")).toBeInTheDocument();

    act(() => {
      agentSubscriber?.onEvent({
        event: { type: "RUN_FINISHED", runId: "run-1" },
      });
    });
    expect(screen.queryByTestId("running-indicator")).not.toBeInTheDocument();
    expect(screen.getByTestId("message-view")).not.toHaveTextContent(
      "<thinking></thinking>",
    );

    act(() => {
      agentSubscriber?.onEvent({
        event: { type: "RUN_STARTED", runId: "run-2" },
      });
    });
    expect(screen.getByTestId("running-indicator")).toBeInTheDocument();

    act(() => {
      agentSubscriber?.onEvent({
        event: { type: "RUN_ERROR", runId: "run-2" },
      });
    });
    expect(screen.queryByTestId("running-indicator")).not.toBeInTheDocument();
  });

  it("never carries a previous run process panel into an empty new thread", () => {
    const { rerender } = render(<ChatPage />);

    act(() => {
      agentSubscriber?.onEvent({
        event: { type: "RUN_STARTED", runId: "previous-run" },
      });
      agentSubscriber?.onToolCallStartEvent?.({
        event: {
          type: "TOOL_CALL_START",
          toolCallId: "previous-tool-call",
          toolCallName: "previous_tool",
        },
      });
    });
    expect(renderedTrace?.executionSteps?.[0].label).toBe("previous tool");

    agentMessages = [];
    activeThreadId = "thread-empty";
    rerender(<ChatPage />);

    expect(screen.getByTestId("message-view")).not.toHaveTextContent(
      "Using tool: previous tool",
    );
    expect(chatButtons()).toHaveLength(3);
  });

  it("shows three starter questions and sends the selected prompt", async () => {
    agentMessages = [];
    render(<ChatPage />);

    const suggestions = chatButtons();
    expect(suggestions).toHaveLength(3);

    suggestions[0].click();

    await waitFor(() => {
      expect(addMessage).toHaveBeenCalledWith(
        expect.objectContaining({ role: "user" }),
      );
      expect(runAgent).toHaveBeenCalledTimes(1);
    });
  });

  it("shows and sends GenBase starters only for the GenBase workflow", async () => {
    agentMessages = [];
    const { rerender } = render(<ChatPage />);
    expect(
      screen.getByRole("button", {
        name: "Show me what workflow-agent can do with the available data.",
      }),
    ).toBeInTheDocument();

    workflowName = "GenBase";
    rerender(<ChatPage />);

    const prompts = [
      "Metadata submission fields and error troubleshooting",
      "Filling in annotation feature tables and troubleshooting errors",
      "Answers to other frequently asked questions",
    ];
    expect(chatButtons()).toHaveLength(prompts.length);
    for (const prompt of prompts) {
      expect(screen.getByRole("button", { name: prompt })).toBeInTheDocument();
    }

    screen.getByRole("button", { name: prompts[0] }).click();
    await waitFor(() => {
      expect(addMessage).toHaveBeenCalledWith(
        expect.objectContaining({ role: "user", content: prompts[0] }),
      );
      expect(runAgent).toHaveBeenCalledTimes(1);
    });
  });

  it("does not let an old starter request clear the next conversation's pending state", async () => {
    let finishOldRun: (() => void) | undefined;
    let finishNewRun: (() => void) | undefined;
    runAgent
      .mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            finishOldRun = resolve;
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            finishNewRun = resolve;
          }),
      );
    agentMessages = [];
    const { rerender } = render(<ChatPage />);
    await act(async () => chatButtons()[0].click());
    expect(screen.getByTestId("running-indicator")).toBeInTheDocument();
    activeThreadId = "new-pending-thread";
    rerender(<ChatPage />);
    await act(async () => chatButtons()[0].click());
    expect(screen.getByTestId("running-indicator")).toBeInTheDocument();
    await act(async () => finishOldRun?.());
    expect(screen.getByTestId("running-indicator")).toBeInTheDocument();
    await act(async () => finishNewRun?.());
    expect(screen.queryByTestId("running-indicator")).not.toBeInTheDocument();
  });

  it("does not let an old URL request clear a newer pending URL question", async () => {
    let finishOldRun: (() => void) | undefined;
    let finishNewRun: (() => void) | undefined;
    runAgent
      .mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            finishOldRun = resolve;
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            finishNewRun = resolve;
          }),
      );
    agentMessages = [];
    currentSearchParams = new URLSearchParams({ query: "Old URL question" });
    const { rerender } = render(<ChatPage />);
    await waitFor(() => expect(runAgent).toHaveBeenCalledTimes(1));
    activeThreadId = "new-url-thread";
    currentSearchParams = new URLSearchParams({ query: "New URL question" });
    rerender(<ChatPage />);
    await waitFor(() => expect(runAgent).toHaveBeenCalledTimes(2));
    await act(async () => finishOldRun?.());
    expect(screen.getByTestId("running-indicator")).toBeInTheDocument();
    await act(async () => finishNewRun?.());
    expect(screen.queryByTestId("running-indicator")).not.toBeInTheDocument();
  });

  it("starts a fresh guest chat only after clearing the previous launch parameters", () => {
    currentSearchParams = new URLSearchParams({
      workflow: "unavailable",
      query: "Do not send this question",
      database: "biosample",
      keep: "1",
    });
    const { rerender } = render(<ChatPage isGuest visitorId="guest-1" />);
    expect(screen.getByTestId("copilot-chat")).toHaveTextContent(
      "workflow-agent:thread-1",
    );

    fireEvent.click(screen.getByRole("button", { name: "workflow-agent" }));
    fireEvent.click(screen.getByRole("option", { name: "BigSearch" }));

    expect(replace).toHaveBeenCalledWith("/guest/workspace-slug/chat?keep=1", {
      scroll: false,
    });
    expect(setActiveWorkflowId).not.toHaveBeenCalled();
    expect(createThread).not.toHaveBeenCalled();
    expect(screen.queryByTestId("copilot-chat")).not.toBeInTheDocument();

    currentSearchParams = new URLSearchParams({ keep: "1" });
    rerender(<ChatPage isGuest visitorId="guest-1" />);

    expect(createThread).toHaveBeenCalledTimes(1);
    expect(setActiveWorkflowId).toHaveBeenCalledWith("BigSearch");
    expect(screen.getByTestId("copilot-chat")).toHaveTextContent(
      "BigSearch:new-guest-thread",
    );
    expect(runAgent).not.toHaveBeenCalled();
  });

  it("keeps the current guest thread when the guest selects the same workflow", () => {
    render(<ChatPage isGuest visitorId="guest-1" />);

    fireEvent.click(screen.getByRole("button", { name: "workflow-agent" }));
    fireEvent.click(screen.getByRole("option", { name: "workflow-agent" }));

    expect(setActiveWorkflowId).not.toHaveBeenCalled();
    expect(createThread).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
  });

  it("hides workflow switching on embedded guest chat", () => {
    currentSearchParams = new URLSearchParams({ embed: "1" });
    render(<ChatPage isGuest visitorId="guest-1" />);

    expect(
      screen.queryByRole("button", { name: "workflow-agent" }),
    ).not.toBeInTheDocument();
  });

  it("runs a URL query once with the selected workflow and removes launch parameters", async () => {
    let finishRun: (() => void) | undefined;
    runAgent.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishRun = resolve;
        }),
    );
    currentSearchParams = new URLSearchParams({
      workflow: "workflow-agent",
      query: "Find BRCA1 pathways",
      embed: "1",
    });

    render(<ChatPage />);

    await waitFor(() => {
      expect(addMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          role: "user",
          content: "Find BRCA1 pathways",
        }),
      );
      expect(runAgent).toHaveBeenCalledTimes(1);
      expect(screen.getByText("Find BRCA1 pathways")).toBeInTheDocument();
      expect(screen.getByTestId("running-indicator")).toBeInTheDocument();
      expect(replace).toHaveBeenCalledWith(
        "/guest/workspace-slug/chat?embed=1",
        { scroll: false },
      );
    });

    await act(async () => finishRun?.());
  });
});
