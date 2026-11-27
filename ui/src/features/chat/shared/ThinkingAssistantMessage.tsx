import React, { useContext } from "react";
import { AssistantMessage } from "@ag-ui/core";
import { twMerge } from "tailwind-merge";
import {
  CopilotChatAssistantMessage,
  CopilotChatAssistantMessageProps,
} from "@copilotkit/react-core/v2";
import {
  ThinkingAccordion,
  RunProgressContext,
  type ExecutionTraceData,
} from "./ThinkingAccordion";
import {
  GwhDownloadMarkdown,
  shouldUseGwhDownloadMarkdown,
} from "./GwhDownloadMarkdown";

export function ThinkingAssistantMessage(
  props: CopilotChatAssistantMessageProps,
) {
  const progress = useContext(RunProgressContext);
  const message = props.message as AssistantMessage & ExecutionTraceData;
  const content = message.content || "";
  const markdownRenderer =
    props.markdownRenderer ??
    (shouldUseGwhDownloadMarkdown(content) ? GwhDownloadMarkdown : undefined);

  // Extract thinking content
  const regex = /<thinking>([\s\S]*?)<\/thinking>/;
  const match = content.match(regex);

  let thinkingContent = "";
  const cleanMessage = { ...message };

  if (match) {
    thinkingContent = match[1].trim();
    // Create a copy of the message with cleaned content for the main display
    cleanMessage.content = content.replace(match[0], "").trim();
  }
  const isRunProgress = message.id.startsWith("dingent-run-progress-");
  const liveProgress =
    isRunProgress && progress?.messageId === message.id ? progress : null;
  const executionSteps = liveProgress?.executionSteps ?? message.executionSteps;
  const executionFailed =
    liveProgress?.executionFailed ?? message.executionFailed;
  const executionStopped =
    liveProgress?.executionStopped ?? message.executionStopped;
  const latestAssistant = props.messages?.findLast(
    (item) => item.role === "assistant",
  );
  const isRunning = Boolean(
    liveProgress
      ? !liveProgress.runHasEnded &&
          (liveProgress.isThinking || props.isRunning)
      : props.isRunning &&
          (isRunProgress ||
            !latestAssistant ||
            latestAssistant.id === message.id),
  );
  if (!match) {
    return (
      <CopilotChatAssistantMessage
        {...props}
        markdownRenderer={markdownRenderer}
      />
    );
  }
  const hasAnswer = cleanMessage.content.trim().length > 0;
  const hasToolCalls = Boolean(cleanMessage.toolCalls?.length);
  const isLivePlaceholder =
    isRunProgress || (!props.messages && !hasAnswer && !hasToolCalls);
  // Old snapshots can contain empty thinking tags on every assistant message.
  if (
    !thinkingContent &&
    !executionSteps?.length &&
    !executionFailed &&
    !executionStopped &&
    !(isLivePlaceholder && isRunning)
  ) {
    return hasAnswer || hasToolCalls ? (
      <CopilotChatAssistantMessage
        {...props}
        message={cleanMessage}
        markdownRenderer={markdownRenderer}
      />
    ) : null;
  }

  return (
    <div
      className={twMerge(
        "flex flex-col gap-2 w-full max-w-full",
        props.className,
      )}
    >
      <ThinkingAccordion
        messageId={message.id}
        key={isRunning ? "running" : "complete"}
        content={thinkingContent}
        isThinking={isRunning}
        defaultExpanded={false}
        steps={executionSteps}
        failed={executionFailed}
        stopped={executionStopped}
      />

      {(hasAnswer || hasToolCalls) && (
        <CopilotChatAssistantMessage
          {...props}
          message={cleanMessage}
          markdownRenderer={markdownRenderer}
          className=""
        />
      )}
    </div>
  );
}
