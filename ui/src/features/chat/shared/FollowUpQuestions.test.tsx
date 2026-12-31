import type { Message } from "@ag-ui/core";
import type { CopilotChatMessageViewProps } from "@copilotkit/react-core/v2";
import type { PropsWithChildren } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { DingentChatMessageView } from "./DingentChatMessageView";
import { answerCopyRenderer } from "./AnswerCopyButton";

vi.mock("@/components/ui/tooltip", () => ({
  Tooltip: ({ children }: PropsWithChildren) => children,
  TooltipTrigger: ({ children }: PropsWithChildren) => children,
  TooltipContent: () => null,
}));

vi.mock("@/features/chat/shared/ThinkingAssistantMessage", () => ({
  ThinkingAssistantMessage: ({ message }: { message: Message }) => (
    <p>{typeof message.content === "string" ? message.content : null}</p>
  ),
}));

vi.mock("@copilotkit/react-core/v2", () => ({
  CopilotChatAssistantMessage: () => null,
  CopilotChatMessageView: ({
    messages,
    assistantMessage: Assistant,
  }: CopilotChatMessageViewProps) => {
    const Footer = answerCopyRenderer.render;
    return messages?.flatMap((message, index) => [
      message.role === "assistant" && typeof Assistant === "function" ? (
        <Assistant key={message.id} message={message} />
      ) : (
        <div key={message.id} data-testid={message.id} />
      ),
      Footer && (
        <Footer
          key={`${message.id}-footer`}
          message={message}
          position="after"
          runId="run"
          messageIndex={index}
          messageIndexInRun={index}
          numberOfMessagesInRun={messages.length}
          agentId="agent"
          stateSnapshot={null}
        />
      ),
    ]);
  },
}));

const user: Message = { id: "user", role: "user", content: "What is a limit?" };
const answer: Message = {
  id: "answer",
  role: "assistant",
  content:
    'A limit describes the value a function approaches.\n\n<!-- dingent-follow-ups: ["Can a limit exist at a discontinuity?", " Can a limit exist at a discontinuity? ", 42, "What is a one-sided limit?", "How do infinite limits work?", "How do limits relate to continuity?", "What if the left and right limits differ?"] -->',
};

describe("reply follow-up questions", () => {
  it("shows up to four distinct questions below the answer and sends the selected text", () => {
    const onFollowUp = vi.fn();
    render(
      <DingentChatMessageView
        onFollowUp={onFollowUp}
        messages={[user, answer]}
      />,
    );
    expect(
      screen.getByText("A limit describes the value a function approaches."),
    ).toBeVisible();
    expect(screen.queryByText(/dingent-follow-ups/)).not.toBeInTheDocument();
    expect(screen.getAllByRole("listitem")).toHaveLength(4);
    fireEvent.click(
      screen.getByRole("button", { name: "What is a one-sided limit?" }),
    );
    expect(onFollowUp).toHaveBeenCalledExactlyOnceWith(
      "What is a one-sided limit?",
    );
  });

  it("keeps previous questions visible but disabled during a new reply and hides the streamed metadata", () => {
    const messages: Message[] = [
      user,
      answer,
      { id: "next-user", role: "user", content: "What is a derivative?" },
      {
        id: "next-answer",
        role: "assistant",
        content: "A derivative measures rate of change.\n<!-- dingent-fol",
      },
    ];
    const { rerender } = render(
      <DingentChatMessageView
        messages={messages}
        isRunning
        onFollowUp={vi.fn()}
      />,
    );
    expect(
      screen.getByText("A derivative measures rate of change."),
    ).toBeVisible();
    expect(screen.queryByText(/dingent-fol/)).not.toBeInTheDocument();
    expect(screen.getAllByRole("listitem")).toHaveLength(4);
    expect(
      screen.getByRole("button", { name: "What is a one-sided limit?" }),
    ).toBeDisabled();
    rerender(
      <DingentChatMessageView messages={messages} onFollowUp={vi.fn()} />,
    );
    expect(
      screen.getByRole("button", {
        name: "Can you summarize your answer to “What is a derivative?” in one sentence?",
      }),
    ).toBeEnabled();
  });

  it("places each turn's suggestions after all its query cards and its copy button", () => {
    const { container } = render(
      <DingentChatMessageView
        messages={[
          user,
          {
            id: "genbase",
            role: "activity",
            activityType: "a2ui-surface",
            content: { type: "genbase-search" },
          },
          {
            id: "gwh",
            role: "activity",
            activityType: "a2ui-surface",
            content: { type: "gwh-search" },
          },
          answer,
          {
            id: "next-question",
            role: "user",
            content: "What is a derivative?",
          },
          {
            id: "next-answer",
            role: "assistant",
            content: "A derivative measures rate of change.",
          },
        ]}
        onFollowUp={vi.fn()}
      />,
    );

    const suggestion = screen.getByRole("button", {
      name: "What is a one-sided limit?",
    });
    const copy = container.querySelector("[data-answer-copy]");
    expect(copy).not.toBeNull();
    for (const element of [
      screen.getByTestId("genbase"),
      screen.getByTestId("gwh"),
      copy!,
    ]) {
      expect(
        element.compareDocumentPosition(suggestion) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    }
    expect(
      suggestion.compareDocumentPosition(screen.getByTestId("next-question")) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });
});
