import type { Message } from "@ag-ui/core";

const marker = "<!-- dingent-follow-ups:";

export function prepareFollowUpQuestions(
  messages: readonly Message[],
  hideCurrentTurn: boolean,
  fallback: (question: string) => string,
) {
  const ordered = Array.from(
    new Map(messages.map((message) => [message.id, message])).values(),
  );
  const lastUser = ordered.findLastIndex((message) => message.role === "user");
  const questions = new Map<string, string[]>();
  const cleanMessages = ordered.map((message, index) => {
    if (message.role !== "assistant" || !message.content) return message;

    const lines = message.content.split("\n");
    let markerLine = lines.findLastIndex((line) => line.startsWith(marker));
    const lastLine = lines.at(-1)?.trimEnd() ?? "";
    if (markerLine < 0 && lastLine.length >= 4 && marker.startsWith(lastLine)) {
      markerLine = lines.length - 1;
    }
    if (markerLine < 0) return message;

    const content = lines.slice(0, markerLine).join("\n").trimEnd();
    const suffix = lines.slice(markerLine).join("\n").trimEnd();
    if (suffix.includes("-->") && !suffix.endsWith("-->")) return message;
    if (
      content &&
      suffix.endsWith("-->") &&
      (!hideCurrentTurn || index < lastUser)
    ) {
      try {
        const parsed: unknown = JSON.parse(suffix.slice(marker.length, -3));
        if (Array.isArray(parsed)) {
          const distinct = new Set<string>();
          for (const item of parsed) {
            if (typeof item !== "string") continue;
            const question = item.trim().replace(/\s+/g, " ");
            if (question && question.length <= 160) distinct.add(question);
            if (distinct.size === 4) break;
          }
          if (distinct.size) questions.set(message.id, [...distinct]);
        }
      } catch {
        // Incomplete or invalid suggestion data should not affect the answer.
      }
    }
    return { ...message, content };
  });

  // Older replies and providers that omit suggestions still get a usable follow-up.
  let userQuestion = "";
  let answerId: string | undefined;
  const addFallback = () => {
    if (answerId && userQuestion && !questions.has(answerId)) {
      questions.set(answerId, [fallback(userQuestion)]);
    }
  };
  for (const message of cleanMessages) {
    if (message.role === "user") {
      addFallback();
      userQuestion =
        typeof message.content === "string"
          ? message.content.trim().replace(/\s+/g, " ")
          : "";
      if (userQuestion.length > 80)
        userQuestion = `${userQuestion.slice(0, 80)}…`;
      answerId = undefined;
    } else if (
      message.role === "assistant" &&
      !message.id.startsWith("dingent-run-progress-") &&
      !message.toolCalls?.length &&
      message.content?.replace(/<thinking>[\s\S]*?<\/thinking>/g, "").trim()
    ) {
      answerId = message.id;
    }
  }
  if (!hideCurrentTurn) addFallback();
  return { cleanMessages, questions };
}
