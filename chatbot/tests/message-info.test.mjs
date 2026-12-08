import { test } from "vitest";
import assert from "node:assert/strict";
import {
  NOT_REPORTED,
  formatTokens,
  fullTime,
  messageInfo,
  messageSentAt,
  messageTimeLabel,
} from "../src/message-info.js";

const row = (info, key) => info.rows.find((r) => r.key === key);

test("new replies show model, elapsed time and token totals", () => {
  const info = messageInfo({
    startedAt: "2026-10-31T04:04:12",
    createdAt: "2026-10-31T04:05:39",
    model: "claude-opus-4-5",
    usage: {
      inputTokens: 4,
      outputTokens: 493,
      cacheReadTokens: 253736,
      cacheWriteTokens: 0,
      totalTokens: 497,
    },
  });
  assert.deepEqual(
    info.rows.map((r) => [r.label, r.value]),
    [
      ["Time", "2026-10-31 04:04"],
      ["Agent", "Main Bot"],
      ["CLI", "CodeBuddy"],
      ["Model", "claude-opus-4-5"],
      ["Duration", "1m 27s"],
    ],
  );
  assert.equal(info.total, 254233);
  assert.equal(info.totalText, "254,233");
  assert.deepEqual(
    info.tokens.map((p) => [p.label, p.text, p.zero]),
    [
      ["Input", "4", false],
      ["Output", "493", false],
      ["Cache reads", "253,736", false],
      ["Cache writes", "0", true],
    ],
  );
});

test('legacy replies fall back to "Not reported" without token details', () => {
  const info = messageInfo({
    createdAt: "2026-10-31T03:52:48",
    speakerName: "Frontend advisor",
  });
  assert.equal(row(info, "time").value, "2026-10-31 03:52");
  assert.equal(row(info, "agent").value, "Frontend advisor");
  assert.equal(row(info, "tool").value, NOT_REPORTED);
  assert.equal(row(info, "model").value, NOT_REPORTED);
  assert.equal(row(info, "model").missing, true);
  assert.equal(row(info, "elapsed").value, NOT_REPORTED);
  assert.equal(info.total, null);
  assert.equal(info.totalText, NOT_REPORTED);
  assert.deepEqual(info.tokens, []);
});

test("short replies and malformed values stay readable", () => {
  const info = messageInfo({
    startedAt: "2026-10-31T03:52:48Z",
    createdAt: "2026-10-31T03:52:48.400Z",
    model: "  ",
    speakerName: " ",
    usage: { inputTokens: "12", outputTokens: -3 },
  });
  assert.equal(row(info, "elapsed").value, "Less than 1s");
  assert.equal(row(info, "model").value, NOT_REPORTED);
  assert.equal(row(info, "agent").value, "Main Bot");
  assert.equal(info.total, 12);
  assert.equal(fullTime("not a date"), NOT_REPORTED);
  assert.equal(formatTokens(1234567), "1,234,567");
  assert.deepEqual(
    messageInfo()
      .rows.map((r) => r.value)
      .slice(1, 3),
    ["Main Bot", NOT_REPORTED],
  );
});

test("coding tool follows each reply's CLI, with a session fallback for legacy replies", () => {
  for (const [engine, expected] of [
    ["codebuddy", "CodeBuddy"],
    ["codex", "Codex"],
    ["claude-code", "Claude Code"],
    ["opencode", "OpenCode"],
    ["cursor", "Cursor"],
    ["agy", "Antigravity"],
    ["kimi", "Kimi Code"],
    ["pi", "Pi"],
    ["dsh", "DeepSeek Harness"],
    ["zcode", "ZCode"],
  ]) {
    assert.equal(row(messageInfo({ model: `${engine}:model` }, "codex"), "tool").value, expected);
  }
  for (const [executor, expected] of [["claude", "Claude Code"], [" CLAUDE ", "Claude Code"], ["Codex", "Codex"]]) {
    assert.equal(row(messageInfo({ model: "legacy-model" }, executor), "tool").value, expected);
  }
  assert.equal(
    row(messageInfo({ model: "claude-opus-4-5", speakerAgentId: "reviewer" }, "codex"), "tool").value,
    NOT_REPORTED,
  );
});

test("every message has a send time; legacy questions use their reply's start", () => {
  const messages = [
    { role: "user", content: "Old question", createdAt: "0001-01-01T00:00:00Z" },
    { role: "assistant", startedAt: "2026-11-01T12:24:51", createdAt: "2026-11-01T12:25:36" },
    { role: "user", content: "New question", createdAt: "2026-11-01T12:30:00" },
    { role: "assistant", createdAt: "2026-11-01T12:31:00" },
    { role: "user", content: "Unanswered" },
  ];
  assert.equal(fullTime(messageSentAt(messages, 0)), "2026-11-01 12:24");
  assert.equal(fullTime(messageSentAt(messages, 1)), "2026-11-01 12:25");
  assert.equal(fullTime(messageSentAt(messages, 2)), "2026-11-01 12:30");
  assert.equal(messageSentAt(messages, 4), null);
  assert.equal(messageSentAt(messages, 9), null);
  assert.equal(messageSentAt([{ role: "assistant", createdAt: "0001-01-01T00:00:00Z" }], 0), null);
});

test("time labels add the date only when it is not today", () => {
  const now = new Date(2026, 10, 1, 18, 0);
  assert.equal(messageTimeLabel(new Date(2026, 10, 1, 9, 5), now), "09:05");
  assert.equal(messageTimeLabel(new Date(2026, 9, 31, 23, 59), now), "10-31 23:59");
  assert.equal(messageTimeLabel(new Date(2025, 11, 1, 8, 0), now), "2025-12-01 08:00");
  assert.equal(messageTimeLabel(null, now), "");
});
