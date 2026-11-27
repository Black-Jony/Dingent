import type { Message } from "@ag-ui/core";
import { describe, expect, it } from "vitest";
import { prepareGwhMessages } from "./gwh-messages";
const user: Message = { id: "user", role: "user", content: "show records" };
const activity: Message = {
  id: "published:activity",
  role: "activity",
  activityType: "a2ui-surface",
  content: { type: "gwh-search", result: { items: [] } },
};
const answer: Message = {
  id: "answer",
  role: "assistant",
  content: "Results follow.",
};
describe("backend-published Gwh displays", () => {
  it("does not infer a table from query results, including count-only responses", () => {
    const messages: Message[] = [
      user,
      {
        id: "query",
        role: "tool",
        toolCallId: "search",
        content: JSON.stringify({
          source: "Gwh",
          term: "human",
          total: 473,
          items: [{ accession: "A.1" }],
        }),
      },
      { ...answer, content: "473" },
    ];
    expect(prepareGwhMessages(messages, false)).toEqual(messages);
  });
  it("defers published activities without modifying their payload or answer", () => {
    const messages = [user, activity, answer];
    expect(prepareGwhMessages(messages, true)).toEqual([user, answer]);
    expect(prepareGwhMessages(messages, false)).toEqual([
      user,
      answer,
      activity,
    ]);
    expect(messages).toEqual([user, activity, answer]);
  });
  it("does not select, merge or deduplicate backend-published results", () => {
    const second = { ...activity, id: "second:activity" };
    expect(prepareGwhMessages([user, activity, second, answer], false)).toEqual(
      [user, answer, activity, second],
    );
  });
  it("keeps published history visible while a subsequent turn runs", () => {
    const next: Message = { id: "next", role: "user", content: "count only" };
    expect(prepareGwhMessages([user, activity, answer, next], true)).toEqual([
      user,
      answer,
      activity,
      next,
    ]);
  });
});
