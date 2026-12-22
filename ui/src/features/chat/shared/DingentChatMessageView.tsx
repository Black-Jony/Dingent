import { ThinkingAssistantMessage } from "@/features/chat/shared/ThinkingAssistantMessage";
import { ThinkingCursor } from "@/features/chat/shared/ThinkingCursor";
import { Button } from "@/components/ui/button";
import { ArrowUpRight } from "lucide-react";
import { useTranslations } from "next-intl";
import { useMemo, type ReactNode } from "react";
import { AnswerCopyContext, AnswerFooterContext } from "./AnswerCopyButton";
import { getAnswerCopyTargets } from "./answer-copy";
import { prepareGenBaseMessages } from "./genbase-messages";
import { prepareGwhMessages } from "./gwh-messages";
import { prepareFollowUpQuestions } from "./follow-up-questions";
import {
  CopilotChatAssistantMessage,
  CopilotChatMessageView,
  type CopilotChatMessageViewProps,
  type CopilotChatAssistantMessageProps,
} from "@copilotkit/react-core/v2";
import type { Message } from "@ag-ui/core";

function EmptyCopyButton() {
  return null;
}

function AnswerAssistantMessage(props: CopilotChatAssistantMessageProps) {
  return <ThinkingAssistantMessage {...props} copyButton={EmptyCopyButton} />;
}

function FollowUpQuestions({
  questions,
  onSelect,
  disabled,
}: {
  questions: readonly string[];
  onSelect: (question: string) => void;
  disabled: boolean;
}) {
  return (
    <ul className="mb-4 flex w-full max-w-3xl flex-col items-start gap-2">
      {questions.map((question) => (
        <li key={question} className="max-w-full">
          <Button
            type="button"
            variant="outline"
            disabled={disabled}
            className="h-auto max-w-full justify-start gap-3 whitespace-normal rounded-lg bg-muted/40 px-3.5 py-2 text-start text-sm font-normal shadow-none hover:bg-muted"
            onClick={() => onSelect(question)}
          >
            <span className="min-w-0 wrap-break-word">{question}</span>
            <ArrowUpRight
              className="size-3.5 shrink-0 text-muted-foreground"
              aria-hidden="true"
            />
          </Button>
        </li>
      ))}
    </ul>
  );
}

export function getLatestPlanMessages(messages: readonly Message[]): Message[] {
  const uniqueMessages = Array.from(
    new Map(messages.map((message) => [message.id, message])).values(),
  );
  const hiddenPlans = new Set<string>();
  let previousPlanId: string | undefined;
  for (const message of uniqueMessages) {
    if (message.role === "user") previousPlanId = undefined;
    if (message.role !== "assistant") continue;
    for (const call of message.toolCalls ?? []) {
      if (call.function.name !== "write_todos") continue;
      if (previousPlanId && previousPlanId !== call.id)
        hiddenPlans.add(previousPlanId);
      previousPlanId = call.id;
    }
  }
  if (!hiddenPlans.size) return uniqueMessages;
  // Filter display copies only: persisted messages and other tool calls stay intact.
  return uniqueMessages.flatMap((message) => {
    if (
      message.role !== "assistant" ||
      !message.toolCalls?.some((call) => hiddenPlans.has(call.id))
    )
      return [message];
    const toolCalls = message.toolCalls.filter(
      (call) => !hiddenPlans.has(call.id),
    );
    if (!toolCalls.length && !message.content?.trim()) return [];
    return [
      {
        ...message,
        toolCalls,
      },
    ];
  });
}

type DingentChatMessageViewProps = CopilotChatMessageViewProps & {
  onFollowUp?: (question: string) => void;
  hideCurrentFollowUps?: boolean;
};

const DingentChatMessageViewImpl = ({
  onFollowUp,
  hideCurrentFollowUps,
  ...props
}: DingentChatMessageViewProps) => {
  const t = useTranslations("Chat.copilot");
  const { cleanMessages, questions } = useMemo(
    () =>
      prepareFollowUpQuestions(
        props.messages ?? [],
        Boolean(props.isRunning || hideCurrentFollowUps),
        (question) => t("followUpFallback", { question }),
      ),
    [props.messages, props.isRunning, hideCurrentFollowUps, t],
  );
  const displayMessages = useMemo(
    () =>
      prepareGwhMessages(
        prepareGenBaseMessages(
          getLatestPlanMessages(cleanMessages),
          Boolean(props.isRunning),
        ),
        Boolean(props.isRunning),
      ),
    [cleanMessages, props.isRunning],
  );
  const targets = useMemo(
    () => getAnswerCopyTargets(displayMessages, Boolean(props.isRunning)),
    [displayMessages, props.isRunning],
  );
  const footers = new Map<string, ReactNode>();
  if (onFollowUp) {
    for (const [anchor, turn] of targets) {
      const answer = turn.findLast((message) => questions.has(message.id));
      const suggestions = answer && questions.get(answer.id);
      if (suggestions) {
        footers.set(
          anchor,
          <FollowUpQuestions
            questions={suggestions}
            onSelect={onFollowUp}
            disabled={Boolean(props.isRunning)}
          />,
        );
      }
    }
  }
  return (
    <AnswerCopyContext.Provider value={targets}>
      <AnswerFooterContext.Provider value={footers}>
        <CopilotChatMessageView
          {...props}
          messages={displayMessages}
          cursor={ThinkingCursor}
          assistantMessage={
            AnswerAssistantMessage as typeof CopilotChatAssistantMessage
          }
        >
          {({ messageElements, interruptElement }) => (
            // Variable-height answers and portal-mounted tables need stable DOM heights.
            // The supported layout slot avoids virtualizer estimates competing with scroll anchoring.
            <div
              data-testid="copilot-message-list"
              className={`copilotKitMessages flex flex-col ${props.className ?? ""}`}
            >
              {messageElements}
              {interruptElement}
            </div>
          )}
        </CopilotChatMessageView>
      </AnswerFooterContext.Provider>
    </AnswerCopyContext.Provider>
  );
};

DingentChatMessageViewImpl.Cursor = ThinkingCursor;
DingentChatMessageViewImpl.AssistantMessage = ThinkingAssistantMessage;

export const DingentChatMessageView = DingentChatMessageViewImpl;
