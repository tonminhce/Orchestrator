import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import ChangesPanel from "../src/ChangesPanel.jsx";
import { diffTotals, mergeChanges, parseUnifiedDiff } from "../src/changes.js";

const PATCH = [
  "diff --git a/web/app/approvals.js b/web/app/approvals.js",
  "--- a/web/app/approvals.js",
  "+++ b/web/app/approvals.js",
  "@@ -10,4 +10,5 @@ render()",
  " const state = load();",
  "-render(state);",
  "+render(state, { batch: true });",
  "+track(state);",
  " return state;",
].join("\n");

function readyChanges(overrides = {}) {
  const files = mergeChanges(
    [
      { path: "web/app/approvals.js", index: " ", worktree: "M" },
      { path: "web/app/new.js", index: "?", worktree: "?" },
    ],
    parseUnifiedDiff(PATCH),
  );
  return {
    status: "ready",
    files,
    repositories: [],
    additions: diffTotals(files).additions,
    deletions: diffTotals(files).deletions,
    truncated: false,
    warning: "",
    reason: "",
    refresh: vi.fn(),
    loadFile: vi.fn(async () => ({ binary: false, hunks: [], additions: 0, deletions: 0 })),
    ...overrides,
  };
}

test("lists changed files with status and line counts", () => {
  const changes = readyChanges();
  render(<ChangesPanel changes={changes} />);
  expect(screen.getByText("approvals.js")).toBeInTheDocument();
  expect(screen.getAllByText("web/app")).toHaveLength(2);
  expect(screen.getByText("files")).toBeInTheDocument();
  expect(screen.getAllByText("+2").length).toBeGreaterThan(0);
  expect(screen.getAllByText("−1").length).toBeGreaterThan(0);
  expect(screen.getByText("Untracked")).toBeInTheDocument();
});

test("opens a file diff and returns to the list", () => {
  const changes = readyChanges();
  render(<ChangesPanel changes={changes} />);
  fireEvent.click(screen.getByText("approvals.js"));
  expect(screen.getByText("Back to the changes list")).toBeInTheDocument();
  expect(screen.getByText("@@ -10,4 +10,5 @@ render()")).toBeInTheDocument();
  expect(screen.getByText("render(state, { batch: true });")).toBeInTheDocument();
  expect(screen.getByText("render(state);")).toBeInTheDocument();
  fireEvent.click(screen.getByText("Back to the changes list"));
  expect(screen.getByText("new.js")).toBeInTheDocument();
});

test("loads untracked file content on demand", async () => {
  const changes = readyChanges({
    loadFile: vi.fn(async () => ({
      binary: false,
      additions: 1,
      deletions: 0,
      hunks: [
        {
          header: "@@ -0,0 +1,1 @@",
          section: "",
          lines: [{ kind: "add", text: "export const ready = true;", oldNo: 0, newNo: 1 }],
        },
      ],
    })),
  });
  render(<ChangesPanel changes={changes} />);
  fireEvent.click(screen.getByText("new.js"));
  expect(await screen.findByText("Git does not track this file yet. Its full contents are shown below.")).toBeInTheDocument();
  expect(changes.loadFile).toHaveBeenCalledTimes(1);
});

test("prepares a workflow draft from the selected workspace text preview", async () => {
  const loadFile = vi.fn(async () => ({ binary: false, additions: 1, deletions: 0, hunks: [
    { header: "@@ -0,0 +1 @@", lines: [{ kind: "add", text: "# Release plan", newNo: 1 }] },
  ] }));
  const prepare = vi.fn();
  const files = mergeChanges([
    { path: "docs/launch.md", index: "?", worktree: "?" },
    { path: "docs/deleted.md", index: " ", worktree: "D" },
  ], []);
  render(<ChangesPanel changes={readyChanges({ files, loadFile })} onPrepareWorkflowDraft={prepare} />);
  fireEvent.click(screen.getByText("launch.md"));
  const use = await screen.findByRole("button", { name: "Save as workflow draft" });
  fireEvent.click(use);
  expect(prepare).toHaveBeenCalledWith({ workspacePath: "docs/launch.md" });
  fireEvent.click(screen.getByText("Back to the changes list"));
  fireEvent.click(screen.getByText("deleted.md"));
  expect(await screen.findByText("# Release plan")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Save as workflow draft" })).toBeNull();
});

test("an unavailable Git view never reports a clean working tree", () => {
  const warning = "Git changes and history are unavailable. You can still browse workspace files.";
  render(<ChangesPanel changes={readyChanges({ files: [], gitUnavailable: true, warning })} />);
  expect(screen.getByRole("alert")).toHaveTextContent(warning);
  expect(screen.queryByText("No uncommitted workspace changes.")).toBeNull();
});

test("shows the empty state and the workspace reason", () => {
  const { rerender } = render(
    <ChangesPanel changes={readyChanges({ files: [], additions: 0, deletions: 0 })} />,
  );
  expect(screen.getByText("No uncommitted workspace changes.")).toBeInTheDocument();
  expect(screen.getByText("Committed or pushed changes are excluded.")).toBeInTheDocument();
  rerender(
    <ChangesPanel
      changes={readyChanges({
        status: "unavailable",
        files: [],
        additions: 0,
        deletions: 0,
        reason: "The workspace has been reclaimed; restore from a saved snapshot if needed.",
      })}
    />,
  );
  expect(
    screen.getByText("The workspace has been reclaimed; restore from a saved snapshot if needed."),
  ).toBeInTheDocument();
});

// Committed work never reaches the panel, so the empty state names the branch
// and links to the code host instead of leaving "0 changes" looking like a broken panel.
test("empty state points at the work branch on the code host", () => {
  render(
    <ChangesPanel
      changes={readyChanges({
        files: [],
        additions: 0,
        deletions: 0,
        repositories: [
          {
            name: "agent-flow",
            cloneUrl: "git@github.com:example/agent-flow.git",
            baseBranch: "main",
            workBranch: "feature/fix-20261102-1912",
          },
        ],
      })}
    />,
  );
  expect(screen.getByText("feature/fix-20261102-1912")).toBeInTheDocument();
  expect(screen.getByText("main")).toBeInTheDocument();
  const link = screen.getByRole("link", { name: /View branch changes in the repository/ });
  expect(link).toHaveAttribute(
    "href",
    "https://github.com/example/agent-flow/compare/main...feature/fix-20261102-1912",
  );
});

test("git failures surface above the empty state", () => {
  render(
    <ChangesPanel
      changes={readyChanges({
        files: [],
        additions: 0,
        deletions: 0,
        warning: "Failed to read Git status",
      })}
    />,
  );
  expect(screen.getByRole("alert")).toHaveTextContent("Failed to read Git status");
});

// A reclaimed workspace is the usual state once the work is pushed, so the
// branch entry stays available there too.
test("a reclaimed workspace still points at the work branch on the code host", () => {
  render(
    <ChangesPanel
      changes={readyChanges({
        status: "unavailable",
        files: [],
        reason: "The workspace has been reclaimed; restore from a saved snapshot if needed.",
        repositories: [
          {
            name: "agent-flow",
            cloneUrl: "https://github.com/example/agent-flow.git",
            baseBranch: "main",
            workBranch: "feature/fix-1",
          },
        ],
      })}
    />,
  );
  expect(screen.getByText("The workspace has been reclaimed; restore from a saved snapshot if needed.")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: /View branch changes in the repository/ })).toHaveAttribute(
    "href",
    "https://github.com/example/agent-flow/compare/main...feature/fix-1",
  );
});
