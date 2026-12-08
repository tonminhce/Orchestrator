import React, { createRef } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, test, vi } from "vitest";

const apiMock = vi.hoisted(() =>
  vi.fn(async () => ({
    items: [
      { id: "ISSUE-1", name: "Requirement 1", type: "issue", projectName: "Project 1" },
      { id: "repo-1", name: "Repository 1", type: "repository", projectName: "Project 1" },
    ],
    nextOffset: 0,
  })),
);
vi.mock("../src/api.js", async (original) => ({
  ...(await original()),
  api: apiMock,
}));

import ActivityTrace from "../src/ActivityTrace.jsx";
import MentionPicker from "../src/MentionPicker.jsx";
import ModelPicker from "../src/ModelPicker.jsx";
import Participants, { Avatar, authorFor, peopleFor } from "../src/Participants.jsx";
import PermissionPicker, { normalizeApprovalMode } from "../src/PermissionPicker.jsx";
import { SidebarSection } from "../src/SidebarPreview.jsx";

describe("pickers and activity", () => {
  test("selects mention categories and results", async () => {
    const user = userEvent.setup();
    const selected = vi.fn();
    const editor = { current: document.createElement("textarea") };
    const ref = createRef();
    render(
      <MentionPicker
        ref={ref}
        projectId="p1"
        trigger={{ query: "", start: 0, end: 1 }}
        onSelect={selected}
        onClose={vi.fn()}
        editor={editor}
        issueId="ISSUE-1"
        onManageIssue={vi.fn()}
        canManageIssue
      />,
    );
    await user.click(screen.getByText("Requirements"));
    expect(await screen.findByText("Requirement 1")).toBeInTheDocument();
    await user.click(screen.getByText("Requirement 1"));
    expect(selected).toHaveBeenCalledWith(expect.objectContaining({ id: "ISSUE-1" }));
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
  });

  test("marks unavailable linked requirement inside mention picker", () => {
    const editor = { current: document.createElement("textarea") };
    render(
      <MentionPicker
        projectId="p1"
        trigger={{ query: "", start: 0, end: 1 }}
        onSelect={vi.fn()}
        onClose={vi.fn()}
        editor={editor}
        issueId="deleted-issue"
        issueUnavailable
        onManageIssue={vi.fn()}
        canManageIssue
      />,
    );
    const contextButton = screen.getByRole("button", { name: /Primary requirement/ });
    expect(contextButton).toHaveClass("is-unavailable");
    expect(contextButton).toHaveTextContent("Linked requirement unavailable");
  });

  test("filters and selects models and permission modes", async () => {
    const user = userEvent.setup();
    const selectModel = vi.fn();
    const selectPermission = vi.fn();
    render(
      <>
        <ModelPicker
          models={[
            { id: "m1", name: "Model 1", provider: "openai", family: "GPT" },
            { id: "m2", name: "Model 2", provider: "anthropic", disabled: true },
          ]}
          value="m1"
          open
          onOpenChange={vi.fn()}
          onSelect={selectModel}
        />
        <PermissionPicker
          value="confirm"
          open
          onOpenChange={vi.fn()}
          onSelect={selectPermission}
        />
      </>,
    );
    await user.type(screen.getByLabelText("Search models"), "Model 1");
    await user.click(screen.getByRole("menuitemradio", { name: /Model 1/ }));
    await user.click(screen.getByRole("menuitemradio", { name: "Full access" }));
    expect(selectModel).toHaveBeenCalledWith("m1");
    expect(selectPermission).toHaveBeenCalledWith("auto");
  });

  test("uses request approval for an unknown mode", () => {
    expect(normalizeApprovalMode("auto")).toBe("auto");
    expect(normalizeApprovalMode("bogus")).toBe("confirm");
    expect(normalizeApprovalMode(undefined)).toBe("confirm");
  });

  test("expands detailed activity including failures", async () => {
    const user = userEvent.setup();
    const start = "2026-01-01T00:00:00Z";
    const finish = "2026-01-01T00:00:03Z";
    const steps = [
      { id: "1", kind: "thinking", text: "Analyzing", startedAt: start, finishedAt: finish },
      { id: "2", kind: "command", tool: "shell", detail: "npm test", output: "ok", startedAt: start, finishedAt: finish },
      { id: "3", kind: "read", detail: "/tmp/file.js", startedAt: start, finishedAt: finish, failed: true, output: "CodeBuddy API Key not configured" },
      { id: "4", kind: "status", text: "Connecting to service", startedAt: start, finishedAt: finish },
    ];
    render(<ActivityTrace steps={steps} startedAt={start} finishedAt={finish} />);
    await user.click(screen.getByText(/Processed in/));
    for (const summary of document.querySelectorAll(".execution-step-title"))
      await user.click(summary);
    expect(screen.getByLabelText("Failed")).toBeInTheDocument();
  });

  test("renders participants, avatars and sidebar section", async () => {
    const user = userEvent.setup();
    const session = {
      id: "s1",
      shared: true,
      unknownParticipants: true,
      participants: [{ id: 1, name: "Testing" }],
      messages: [{ role: "user", authorId: 1, authorName: "Testing" }],
    };
    const users = [{ id: 1, chineseName: "Test User", loginName: "tester" }];
    expect(authorFor(session.messages[0], session, users).name).toBe("Test User");
    expect(peopleFor(session, users)).toHaveLength(1);
    render(
      <>
        <Participants session={session} users={users} />
        <Participants session={session} users={users} compact />
        <Avatar person={{ name: "Alice", loginName: "a" }} />
        <SidebarSection title="Project 1" icon="folder" count={2} expanded onToggle={vi.fn()}>
          <span>Session item</span>
        </SidebarSection>
      </>,
    );
    await user.click(screen.getByText("Project 1"));
    fireEvent.error(document.querySelector('img[src*="tester"]'));
    expect(screen.getByText("Session item")).toBeInTheDocument();
  });

  test("stacks participant avatars and folds extra speakers into a counter", () => {
    const participants = ["Alice", "Bob", "Carol", "Dave"].map((name, index) => ({
      id: index + 1,
      name,
    }));
    const { container } = render(
      <Participants session={{ id: "s2", participants }} users={[]} compact />,
    );
    expect(container.querySelectorAll(".human-avatar")).toHaveLength(3);
    expect(container.querySelectorAll(".human-avatar.is-stacked")).toHaveLength(2);
    expect(container.querySelector(".participant-count").textContent).toBe("+1");
  });
});
