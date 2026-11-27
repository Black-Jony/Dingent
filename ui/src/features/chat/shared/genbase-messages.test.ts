import type { Message } from "@ag-ui/core";
import { describe, expect, it } from "vitest";
import { prepareGenBaseMessages } from "./genbase-messages";
const user: Message = { id: "user", role: "user", content: "show records" };
const activity: Message = {
  id: "published:activity",
  role: "activity",
  activityType: "a2ui-surface",
  content: { type: "genbase-search", result: { items: [] } },
};
const answer: Message = {
  id: "answer",
  role: "assistant",
  content: "Results follow.",
};
describe("backend-published GenBase displays", () => {
  it("does not infer a table from query results, including count-only responses", () => {
    const messages: Message[] = [
      user,
      {
        id: "query",
        role: "tool",
        toolCallId: "search",
        content: JSON.stringify({
          source: "GenBase",
          term: "human",
          total: 473,
          items: [{ accession: "A.1" }],
        }),
      },
      { ...answer, content: "473" },
    ];
    expect(prepareGenBaseMessages(messages, false)).toEqual(messages);
  });
  it("defers published activities without modifying their payload or answer", () => {
    const messages = [user, activity, answer];
    expect(prepareGenBaseMessages(messages, true)).toEqual([user, answer]);
    expect(prepareGenBaseMessages(messages, false)).toEqual([
      user,
      answer,
      activity,
    ]);
    expect(messages).toEqual([user, activity, answer]);
  });
  it("does not select, merge or deduplicate backend-published results", () => {
    const second = { ...activity, id: "second:activity" };
    expect(
      prepareGenBaseMessages([user, activity, second, answer], false),
    ).toEqual([user, answer, activity, second]);
  });
  it("keeps published history visible while a subsequent turn runs", () => {
    const next: Message = { id: "next", role: "user", content: "count only" };
    expect(
      prepareGenBaseMessages([user, activity, answer, next], true),
    ).toEqual([user, answer, activity, next]);
  });
});
