import React from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
const { apiMock, writeMock } = vi.hoisted(() => ({ apiMock: vi.fn(), writeMock: vi.fn() }));
vi.mock("../src/api", () => ({
  api: apiMock,
  write: writeMock,
  sessionPath: (id) => `/api/assistant/sessions/${id}`,
}));
import NativeApprovalPanel from "../src/NativeApprovalPanel";
import { useNativeApprovals } from "../src/useNativeApprovals";
import { sessionReplyStatus } from "../src/session-status.js";

const createdAt = new Date(Date.now() - 5000).toISOString();
const item = {
  id: "a1",
  actorId: 1,
  tool: "Bash",
  summary: "git push",
  input: { command: "git push origin fix" },
  createdAt,
};
const chat = { session: { id: "chat1" }, user: { id: 1 }, busy: true };

// One component on purpose: the status line, the cards and the poll must all
// agree, because they read the same hook.
function Probe({ chat: current }) {
  const approvals = useNativeApprovals(current);
  const status = sessionReplyStatus(current.session, {
    generation: null,
    busy: current.busy,
    approvalCount: approvals.count,
  });
  return (
    <div>
      <span data-testid="status">{status.label}</span>
      <span data-testid="state">{status.state}</span>
      <NativeApprovalPanel approvals={approvals} />
    </div>
  );
}

const cardCount = () => document.querySelectorAll(".native-approval").length;
const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(0); });
const advance = (ms) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

beforeEach(() => {
  apiMock.mockReset();
  writeMock.mockReset();
  writeMock.mockResolvedValue({});
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  cleanup();
});

test("the waiting state and the card appear together within one poll", async () => {
  apiMock.mockResolvedValueOnce([]).mockResolvedValue([item]);
  render(<Probe chat={chat} />);
  await settle();
  expect(screen.getByTestId("status")).toHaveTextContent("Replying");
  expect(cardCount()).toBe(0);

  await advance(999);
  expect(cardCount()).toBe(0);
  expect(screen.getByTestId("state")).toHaveTextContent("running");

  await advance(1);
  expect(screen.getByTestId("status")).toHaveTextContent("Awaiting approval");
  expect(screen.getByTestId("state")).toHaveTextContent("waiting_approval");
  expect(cardCount()).toBe(1);
});

test("a local, read-only or finished conversation never asks for approvals", async () => {
  const view = render(<Probe chat={{ ...chat, busy: false }} />);
  await settle();
  expect(apiMock).not.toHaveBeenCalled();
  view.rerender(<Probe chat={{ ...chat, local: true }} />);
  await settle();
  expect(apiMock).not.toHaveBeenCalled();
  view.rerender(<Probe chat={{ ...chat, readOnly: true }} />);
  await settle();
  expect(apiMock).not.toHaveBeenCalled();
});

test("approving sends one decision, then the card and the waiting state go together", async () => {
  apiMock.mockResolvedValue([item]);
  render(<Probe chat={chat} />);
  await settle();
  await advance(1000);
  expect(cardCount()).toBe(1);

  fireEvent.click(screen.getByRole("button", { name: "Approve this action" }));
  await settle();
  expect(writeMock).toHaveBeenCalledWith("/api/assistant/sessions/chat1/native-approvals/a1", {
    decision: "allow",
  });
  expect(cardCount()).toBe(0);
  expect(screen.getByTestId("status")).toHaveTextContent("Replying");
});

test("denying sends the deny decision for that item only", async () => {
  const other = { ...item, id: "a2", tool: "Bash", input: { command: "gh pr create" }, createdAt };
  apiMock.mockResolvedValue([item, other]);
  render(<Probe chat={chat} />);
  await settle();
  await advance(1000);
  fireEvent.click(screen.getAllByRole("button", { name: "Reject" })[0]);
  await settle();
  expect(writeMock).toHaveBeenCalledWith("/api/assistant/sessions/chat1/native-approvals/a1", {
    decision: "deny",
  });
  expect(screen.queryByText("git push origin fix")).toBeNull();
  expect(screen.getByText("gh pr create")).toBeInTheDocument();
});

test("a failed decision keeps the card and says why", async () => {
  apiMock.mockResolvedValue([item]);
  writeMock.mockRejectedValueOnce(new Error("Approval failed. Try again."));
  render(<Probe chat={chat} />);
  await settle();
  await advance(1000);
  fireEvent.click(screen.getByRole("button", { name: "Approve this action" }));
  await settle();
  expect(screen.getByRole("alert")).toHaveTextContent("Approval failed. Try again.");
  expect(cardCount()).toBe(1);
  expect(screen.getByRole("button", { name: "Approve this action" })).toBeEnabled();
});

test("an approval that expired with its turn is removed and reported", async () => {
  apiMock.mockResolvedValue([item]);
  writeMock.mockRejectedValueOnce(
    Object.assign(new Error("This turn has ended, so the approval is no longer valid"), { status: 409 }),
  );
  render(<Probe chat={chat} />);
  await settle();
  await advance(1000);
  fireEvent.click(screen.getByRole("button", { name: "Approve this action" }));
  await settle();
  expect(screen.getByRole("status")).toHaveTextContent("This turn has ended, so the approval is no longer valid");
  expect(cardCount()).toBe(0);
});

test("the expired notice ends with its turn and never shows beside a new card", async () => {
  apiMock.mockResolvedValue([item]);
  writeMock.mockRejectedValueOnce(
    Object.assign(new Error("This turn has ended, so the approval is no longer valid"), { status: 409 }),
  );
  const view = render(<Probe chat={chat} />);
  await settle();
  await advance(1000);
  fireEvent.click(screen.getByRole("button", { name: "Approve this action" }));
  await settle();
  expect(screen.getByRole("status")).toHaveTextContent("This turn has ended, so the approval is no longer valid");

  // Clear the expired notice when the turn ends so it never appears beside the next turn's card.
  view.rerender(<Probe chat={{ ...chat, busy: false }} />);
  await settle();
  expect(screen.queryByRole("status")).toBeNull();

  const next = { ...item, id: "a2", input: { command: "gh pr create" } };
  apiMock.mockResolvedValue([next]);
  view.rerender(<Probe chat={chat} />);
  await settle();
  await advance(1000);
  expect(screen.getByText("gh pr create")).toBeInTheDocument();
  expect(screen.queryByText("This turn has ended, so the approval is no longer valid")).toBeNull();
});

test("a new pending write clears the stale expired notice within the same turn", async () => {
  apiMock.mockResolvedValue([item]);
  writeMock.mockRejectedValueOnce(
    Object.assign(new Error("This turn has ended, so the approval is no longer valid"), { status: 409 }),
  );
  render(<Probe chat={chat} />);
  await settle();
  await advance(1000);
  fireEvent.click(screen.getByRole("button", { name: "Approve this action" }));
  await settle();
  expect(screen.getByRole("status")).toHaveTextContent("This turn has ended, so the approval is no longer valid");

  // Even if the server already ended the turn while the UI is still busy, a new card clears the stale notice.
  apiMock.mockResolvedValue([{ ...item, id: "a2", input: { command: "gh pr create" } }]);
  await advance(1000);
  expect(screen.getByText("gh pr create")).toBeInTheDocument();
  expect(screen.queryByText("This turn has ended, so the approval is no longer valid")).toBeNull();
});

test("cards follow the order the writes were raised in", async () => {
  const later = { ...item, id: "a2", input: { command: "git push origin main" }, createdAt: new Date(Date.now() - 1000).toISOString() };
  apiMock.mockResolvedValue([later, item]);
  const { container } = render(<Probe chat={chat} />);
  await settle();
  await advance(1000);
  expect(
    [...container.querySelectorAll(".native-approval")].map((card) => card.dataset.approvalId),
  ).toEqual(["a1", "a2"]);
});

test("another speaker's pending write is never shown", async () => {
  apiMock.mockResolvedValue([item, { ...item, id: "a9", actorId: 2, input: { command: "git push theirs" } }]);
  render(<Probe chat={chat} />);
  await settle();
  await advance(1000);
  expect(screen.getByText("git push origin fix")).toBeInTheDocument();
  expect(screen.queryByText("git push theirs")).toBeNull();
});

test("a poll already in flight when the decision lands does not bring the card back", async () => {
  let hold;
  apiMock
    .mockResolvedValueOnce([item])
    .mockImplementationOnce(() => new Promise((resolve) => { hold = resolve; }))
    .mockResolvedValue([]);
  render(<Probe chat={chat} />);
  await settle();
  await advance(1000);
  expect(cardCount()).toBe(1);
  fireEvent.click(screen.getByRole("button", { name: "Approve this action" }));
  await settle();
  expect(cardCount()).toBe(0);
  await act(async () => { hold([item]); await vi.advanceTimersByTimeAsync(0); });
  expect(cardCount()).toBe(0);
});

test("the turn ending clears the cards and stops the poll", async () => {
  apiMock.mockResolvedValue([item]);
  const view = render(<Probe chat={chat} />);
  await settle();
  await advance(1000);
  expect(cardCount()).toBe(1);
  view.rerender(<Probe chat={{ ...chat, busy: false }} />);
  await settle();
  expect(cardCount()).toBe(0);
  expect(screen.getByTestId("status")).toHaveTextContent("No reply in progress");
  expect(vi.getTimerCount()).toBe(0);
});

test("leaving the conversation clears the cards and the pending request", async () => {
  apiMock.mockResolvedValue([item]);
  const view = render(<Probe chat={chat} />);
  await settle();
  await advance(1000);
  expect(cardCount()).toBe(1);
  // Another conversation has its own pending approvals; switching must clear the previous cards immediately.
  apiMock.mockResolvedValue([]);
  view.rerender(<Probe chat={{ ...chat, session: { id: "chat2" } }} />);
  expect(cardCount()).toBe(0);
  await settle();
  expect(cardCount()).toBe(0);
  view.unmount();
  expect(vi.getTimerCount()).toBe(0);
});

test.each(["conversation", "generation"])("a late decision from the previous %s leaves the current approval alone", async (scope) => {
  const first = { ...chat, generation: { id: "turn1" } };
  const second = scope === "conversation"
    ? { ...first, session: { id: "chat2" } }
    : { ...first, generation: { id: "turn2" } };
  const next = { ...item, id: "a2", input: { command: "git push origin next" } };
  let rejectPrevious;
  let finishCurrent;
  apiMock.mockResolvedValue([item]);
  writeMock
    .mockImplementationOnce(() => new Promise((_, reject) => { rejectPrevious = reject; }))
    .mockImplementationOnce(() => new Promise((resolve) => { finishCurrent = resolve; }));
  const view = render(<Probe chat={first} />);
  await settle();
  fireEvent.click(screen.getByRole("button", { name: "Approve this action" }));

  apiMock.mockResolvedValue([next]);
  view.rerender(<Probe chat={second} />);
  await settle();
  await advance(1000);
  fireEvent.click(screen.getByRole("button", { name: "Approve this action" }));
  await act(async () => {
    rejectPrevious(Object.assign(new Error("Previous approval expired"), { status: 409 }));
  });

  expect(screen.getByRole("button", { name: "Approve this action" })).toBeDisabled();
  expect(screen.queryByText("Previous approval expired")).toBeNull();
  expect(screen.getByText("git push origin next")).toBeInTheDocument();
  await act(async () => { finishCurrent({}); });
  expect(cardCount()).toBe(0);
});
