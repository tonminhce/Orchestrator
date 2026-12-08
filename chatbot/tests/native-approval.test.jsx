import React from "react";
import { render, screen } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import NativeApprovalPanel, {
  approvalCommandText,
  approvalKind,
  hasHiddenFields,
  localizedSummary,
} from "../src/NativeApprovalPanel";

const decide = vi.fn();
const waited = (seconds) => new Date(Date.now() - (seconds * 1000 + 500)).toISOString();
const approvals = (items, extra = {}) => ({
  items,
  count: items.length,
  saving: "",
  error: "",
  expired: "",
  decide,
  ...extra,
});
const gitPush = {
  id: "a1",
  actorId: 1,
  tool: "Bash",
  summary: "git push",
  input: { command: "git push origin fix" },
  createdAt: waited(32),
};

test("the card states the tool, the redacted command and the risk of a push", () => {
  const { container } = render(<NativeApprovalPanel approvals={approvals([gitPush])} />);
  expect(screen.getByText("Awaiting approval")).toBeInTheDocument();
  expect(container.querySelector(".native-approval-summary")).toHaveTextContent("git push");
  expect(container.querySelector(".native-approval-kind")).toHaveTextContent("git push");
  expect(screen.getByText("git push origin fix")).toBeInTheDocument();
  expect(screen.getByText("Bash")).toBeInTheDocument();
  expect(screen.getByText("Waiting 32 seconds")).toBeInTheDocument();
  expect(
    screen.getByText("Pushes the local commits to the remote repository. Orqestra cannot undo the push."),
  ).toBeInTheDocument();
  // Expiry note omits minutes to avoid drifting from backend approval timeouts.
  expect(screen.getByText(/This approval expires when the reply stops/)).toBeInTheDocument();
  expect(screen.queryByText(/\d+\s*minute/)).toBeNull();
  const card = container.querySelector(".native-approval");
  expect(card.getAttribute("data-approval-id")).toBe("a1");
  expect(card.getAttribute("data-tool")).toBe("Bash");
  // Primary action is on the right; DOM order matches focus order.
  const buttons = [...card.querySelectorAll(".native-approval-actions button")];
  expect(buttons.map((button) => button.textContent)).toEqual(["Reject", "Approve this action"]);
});

test("a remote repository write names itself and warns that others will see it", () => {
  const { container } = render(
    <NativeApprovalPanel
      approvals={approvals([
        { id: "a2", actorId: 1, tool: "Bash", summary: "GitHub CLI write", input: { command: "gh pr create" } },
      ])}
    />,
  );
  // Kind label follows the server summary, and the command block shows the exact command to approve.
  expect(container.querySelector(".native-approval-kind")).toHaveTextContent("GitHub CLI write");
  expect(container.querySelector(".native-approval-input")).toHaveTextContent("gh pr create");
  expect(
    screen.getByText("Creates or modifies records in the remote repository, where other people with access can see them."),
  ).toBeInTheDocument();
});

test("English approval describes the remote write and preserves the command exactly", () => {
  document.documentElement.dataset.lang = "en";
  try {
    const command = "gh pr create --draft --title 'Prepare release'";
    const item = { ...gitPush, summary: "GitHub CLI write", input: { command } };
    const { container } = render(<NativeApprovalPanel approvals={approvals([item])} />);
    expect(screen.getByRole("button", { name: "Approve this action" })).toBeEnabled();
    expect(container.querySelector(".native-approval-summary")).toHaveTextContent("GitHub CLI write");
    expect(container.querySelector("pre").textContent).toBe(command);
  } finally {
    delete document.documentElement.dataset.lang;
  }
});

test("approval keeps English write labels and normalizes legacy server labels", () => {
  const http = { id: "h1", actorId: 1, tool: "Bash", summary: "HTTP write", input: { command: "curl -X POST https://example.test/api" } };
  const legacyHttp = { id: "h2", actorId: 1, tool: "Bash", summary: "HTTP \u5199\u8bf7\u6c42", input: { command: "curl -X POST https://example.test/api" } };
  const cluster = { id: "c1", actorId: 1, tool: "Bash", summary: "Cluster or infrastructure change", input: { command: "kubectl apply -f deploy.yaml" } };
  const knowledge = { id: "k1", actorId: 1, tool: "knowledge_save", summary: "\u77e5\u8bc6\u5e93\u5199\u5165\u64cd\u4f5c\uff1aknowledge_save", input: { command: "knowledge save" } };
  const { container: httpCard } = render(<NativeApprovalPanel approvals={approvals([http])} />);
  expect(httpCard.querySelector(".native-approval-summary")).toHaveTextContent("HTTP write");
  expect(httpCard.querySelector(".native-approval-kind")).toHaveTextContent("HTTP write");
  const { container: legacyHttpCard } = render(<NativeApprovalPanel approvals={approvals([legacyHttp])} />);
  expect(legacyHttpCard.querySelector(".native-approval-summary")).toHaveTextContent("HTTP write request");
  expect(legacyHttpCard.querySelector(".native-approval-kind")).toHaveTextContent("HTTP write request");
  const { container: clusterCard } = render(<NativeApprovalPanel approvals={approvals([cluster])} />);
  expect(clusterCard.querySelector(".native-approval-summary")).toHaveTextContent("Cluster or infrastructure change");
  expect(clusterCard.querySelector(".native-approval-kind")).toHaveTextContent("Cluster or infrastructure change");
  const { container: knowledgeCard } = render(<NativeApprovalPanel approvals={approvals([knowledge])} />);
  expect(knowledgeCard.querySelector(".native-approval-summary")).toHaveTextContent("Knowledge base write: knowledge_save");
  expect(knowledgeCard.querySelector(".native-approval-kind")).toHaveTextContent("External write");
});

test("MCP write keeps the configured names and translates legacy hidden-fields notes", () => {
  const item = {
    id: "m2",
    actorId: 1,
    tool: "stories_update",
    summary: "TAPD · stories_update\uff082 \u4e2a\u5b57\u6bb5\u5df2\u9690\u85cf\uff1atoken\u3001password\uff09",
    input: { server: "tapd", tool: "stories_update", arguments: { token: "[redacted]", password: "[redacted]" } },
  };
  const { container } = render(<NativeApprovalPanel approvals={approvals([item])} />);
  expect(container.querySelector(".native-approval-summary")).toHaveTextContent(
    "TAPD · stories_update (2 hidden fields: token, password)",
  );
  expect(container.querySelector(".native-approval-kind")).toHaveTextContent("External MCP write");
  expect(localizedSummary("Board · cards_create\uff081 \u4e2a\u5b57\u6bb5\u5df2\u9690\u85cf\uff1atoken\uff09")).toBe(
    "Board · cards_create (1 hidden field: token)",
  );
});

test("approval normalizes server labels and the hidden-fields note even for standard English payloads", () => {
  expect(approvalKind("Cluster or infrastructure change").kind).toBe("Cluster or infrastructure change");
  expect(approvalKind("HTTP write").kind).toBe("HTTP write");
  const knowledge = { id: "k2", actorId: 1, tool: "knowledge_save", summary: "Knowledge base write: knowledge_save", input: { command: "knowledge save" } };
  const mcp = {
    id: "m3",
    actorId: 1,
    tool: "stories_update",
    summary: "TAPD · stories_update (2 hidden fields: token, password)",
    input: { server: "tapd", tool: "stories_update", arguments: { token: "[redacted]" } },
  };
  const { container } = render(<NativeApprovalPanel approvals={approvals([knowledge, mcp])} />);
  const summaries = [...container.querySelectorAll(".native-approval-summary")];
  expect(summaries[0]).toHaveTextContent("Knowledge base write: knowledge_save");
  expect(summaries[1]).toHaveTextContent("TAPD · stories_update (2 hidden fields: token, password)");
});

test("an external MCP write keeps the arguments and flags hidden fields", () => {
  const { container } = render(
    <NativeApprovalPanel
      approvals={approvals([
        {
          id: "mcp1",
          actorId: 1,
          tool: "stories_update",
          summary: "TAPD · stories_update (1 hidden field: token)",
          input: { server: "tapd", tool: "stories_update", arguments: { id: "456", token: "[redacted]" } },
        },
      ])}
    />,
  );
  expect(screen.getByText("External MCP write")).toBeInTheDocument();
  expect(screen.getByText("stories_update")).toBeInTheDocument();
  expect(container.querySelector("pre").textContent).toContain('"token": "[redacted]"');
  expect(screen.getByText("Contains redacted sensitive fields")).toBeInTheDocument();
  expect(
    screen.getByText("Writes to a third-party system through the platform gateway."),
  ).toBeInTheDocument();
});

test("a command without hidden fields does not claim any", () => {
  render(<NativeApprovalPanel approvals={approvals([gitPush])} />);
  expect(screen.queryByText("Contains redacted sensitive fields")).toBeNull();
});

test("only the card being decided is disabled, so another write can be answered", () => {
  render(
    <NativeApprovalPanel
      approvals={approvals(
        [gitPush, { ...gitPush, id: "a3", input: { command: "git push origin main" }, createdAt: waited(1) }],
        { saving: "a1" },
      )}
    />,
  );
  const cards = [...document.querySelectorAll(".native-approval")];
  expect(cards).toHaveLength(2);
  const [first, second] = cards;
  expect(first.querySelectorAll("button:disabled")).toHaveLength(2);
  expect(second.querySelectorAll("button:disabled")).toHaveLength(0);
});

test("a failed decision is reported with the card still in place", () => {
  render(<NativeApprovalPanel approvals={approvals([gitPush], { error: "Approval failed. Try again." })} />);
  expect(screen.getByRole("alert")).toHaveTextContent("Approval failed. Try again.");
  expect(screen.getByText("git push origin fix")).toBeInTheDocument();
});

test("an expired approval is reported even though its card is gone", () => {
  render(<NativeApprovalPanel approvals={approvals([], { expired: "This turn has ended, so the approval is no longer valid" })} />);
  expect(screen.getByRole("status")).toHaveTextContent("This turn has ended, so the approval is no longer valid");
});

test("nothing is rendered while no write waits", () => {
  const { container } = render(<NativeApprovalPanel approvals={approvals([])} />);
  expect(container).toBeEmptyDOMElement();
});

test("the card wording is derived from the summary the server sent", () => {
  expect(approvalKind("git push").kind).toBe("git push");
  expect(approvalKind("GitLab API write").risk).toMatch(/remote repository/);
  expect(approvalKind("HTTP write").kind).toBe("HTTP write");
  expect(approvalKind("Push container image: app:v1").risk).toMatch(/container registry/);
  expect(approvalKind("Cluster or infrastructure change").risk).toMatch(/cluster/);
  expect(approvalKind("TAPD · stories_update")).toEqual({
    kind: "External MCP write",
    risk: "Writes to a third-party system through the platform gateway.",
  });
  // Even an unrecognized summary renders a clear card and is never hidden.
  expect(approvalKind("")).toEqual({
    kind: "External write",
    risk: "Writes to a system outside this conversation's sandbox.",
  });
});

test("the command block shows the approved payload as the server sent it", () => {
  expect(approvalCommandText({ command: "ls -la" })).toBe("ls -la");
  expect(approvalCommandText({ cmd: ["git", "push"] })).toBe("git push");
  expect(approvalCommandText({ arguments: { a: 1 } })).toBe('{\n  "arguments": {\n    "a": 1\n  }\n}');
  expect(hasHiddenFields("[redacted]")).toBe(true);
  expect(hasHiddenFields("git push")).toBe(false);
});
