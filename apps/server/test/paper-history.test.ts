import { describe, expect, it } from "vitest";
import type { ChatMessageRecord } from "@codefly/protocol";
import { PRUNE_MARKER } from "../src/llm/history-budget.js";
import { paperHistoryForModel } from "../src/paper/service.js";

function record(
  id: string,
  role: ChatMessageRecord["role"],
  content: string,
  extra: Partial<ChatMessageRecord> = {},
): ChatMessageRecord {
  const now = new Date().toISOString();
  return {
    id,
    sessionId: "s_paper",
    role,
    content,
    status: "complete",
    createdAt: now,
    updatedAt: now,
    ...extra,
  };
}

describe("paperHistoryForModel", () => {
  it("keeps the full text when under budget", () => {
    const records = [
      record("u1", "user", "read it"),
      record("a1", "assistant", "", {
        toolCalls: [
          { id: "c1", name: "paper_read", arguments: '{"paper_id":"p_1"}' },
        ],
      }),
      record("t1", "tool", "full paper text", {
        toolCallId: "c1",
        toolName: "paper_read",
        meta: { kind: "paper", paperId: "p_1", pageRange: "1-5" },
      }),
      record("a2", "assistant", "summary"),
    ];
    const messages = paperHistoryForModel(records, 10_000);
    const tool = messages.find((message) => message.role === "tool");
    expect(tool?.content).toBe("full paper text");
  });

  it("compresses older paper reads once over budget", () => {
    const long = "x".repeat(10_000);
    const records = [
      record("u1", "user", "read paper one"),
      record("a1", "assistant", "", {
        toolCalls: [
          { id: "c1", name: "paper_read", arguments: '{"paper_id":"p_1"}' },
        ],
      }),
      record("t1", "tool", long, {
        toolCallId: "c1",
        toolName: "paper_read",
        meta: {
          kind: "paper",
          paperId: "p_1",
          paperTitle: "Paper One",
          pageRange: "1-5",
        },
      }),
      record("a2", "assistant", "summary one"),
      record("u2", "user", "now paper two"),
      record("a3", "assistant", "", {
        toolCalls: [
          { id: "c2", name: "paper_read", arguments: '{"paper_id":"p_2"}' },
        ],
      }),
      record("t2", "tool", "recent text", {
        toolCallId: "c2",
        toolName: "paper_read",
        meta: { kind: "paper", paperId: "p_2", pageRange: "1-2" },
      }),
      record("a4", "assistant", "summary two"),
    ];

    const messages = paperHistoryForModel(records, 2_000);
    const tools = messages.filter((message) => message.role === "tool");
    expect(tools).toHaveLength(2);
    expect(String(tools[0]?.content)).toContain(PRUNE_MARKER);
    expect(String(tools[0]?.content).length).toBeLessThan(long.length);
    expect(tools[1]?.content).toBe("recent text");
  });

  it("uses the paper-specific stub when a read must be minimized", () => {
    const long = "x".repeat(10_000);
    const records = [
      record("u1", "user", "read paper one"),
      record("a1", "assistant", "", {
        toolCalls: [
          { id: "c1", name: "paper_read", arguments: '{"paper_id":"p_1"}' },
        ],
      }),
      record("t1", "tool", long, {
        toolCallId: "c1",
        toolName: "paper_read",
        meta: {
          kind: "paper",
          paperId: "p_1",
          paperTitle: "Paper One",
          pageRange: "1-5",
        },
      }),
      record("a2", "assistant", "done"),
    ];

    const messages = paperHistoryForModel(records, 40);
    const tool = messages.find((message) => message.role === "tool");
    expect(String(tool?.content)).toContain("omitted from model context");
    expect(String(tool?.content)).toContain("Paper One");
    expect(String(tool?.content)).toContain("pages 1-5");
  });

  it("compresses oldest reads most within a single long turn", () => {
    const long = "y".repeat(10_000);
    const records: ChatMessageRecord[] = [
      record("u1", "user", "read several papers"),
    ];
    for (let index = 0; index < 4; index += 1) {
      records.push(
        record(`a${index}`, "assistant", "", {
          toolCalls: [
            {
              id: `c${index}`,
              name: "paper_read",
              arguments: '{"paper_id":"p"}',
            },
          ],
        }),
        record(`t${index}`, "tool", long, {
          toolCallId: `c${index}`,
          toolName: "paper_read",
          meta: { kind: "paper", paperId: "p", pageRange: String(index + 1) },
        }),
      );
    }
    records.push(record("final", "assistant", "done"));

    const messages = paperHistoryForModel(records, 6_000);
    const tools = messages.filter((message) => message.role === "tool");
    expect(tools).toHaveLength(4);
    const lengths = tools.map((tool) =>
      Array.from(String(tool.content)).length,
    );
    expect(lengths[0]).toBeLessThan(lengths[3]!);
    expect(String(tools[0]?.content)).toContain(PRUNE_MARKER);
    // The newest read stays in the protected working tail when older reads
    // can absorb the reduction.
    expect(tools[3]?.content).toBe(long);
  });
});
