import React from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, test, vi } from "vitest";
import ActivityTrace, { ReplyTimeline } from "../src/ActivityTrace.jsx";
import { mergeActivity } from "../src/activity.js";

const start = "2026-01-01T00:00:00Z";
const finish = "2026-01-01T00:01:05Z";
const tool = (id, detail, extra = {}) => ({
  id,
  kind: "tool",
  tool: "Bash",
  detail,
  startedAt: start,
  finishedAt: finish,
  ...extra,
});

describe("Codex-style activity trace", () => {
  test("loads deferred steps only when opened and lets a failed read retry", async () => {
    const user = userEvent.setup();
    const loadActivity = vi.fn().mockRejectedValueOnce(Error("Failed to load")).mockResolvedValueOnce([]);
    const view = render(<ReplyTimeline steps={[]} startedAt={start} finishedAt={finish}
      deferredActivity={{ sessionId: "s1", index: 42, activityRef: "saved", loadActivity }} />);
    expect(loadActivity).not.toHaveBeenCalled();
    await user.click(view.container.querySelector("summary"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Failed to load");
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(loadActivity).toHaveBeenCalledTimes(2);
    expect(loadActivity).toHaveBeenLastCalledWith("s1", 42, "saved");
  });

  test("Docker build progress updates one visible row and settles on completion", () => {
    const build = { kind: "tool", tool: "workspace_docker_build", id: "build", at: start };
    let detail = "Reading base image info";
    let steps = mergeActivity([], [{ data: { ...build, detail } }]);
    const view = render(<ReplyTimeline steps={steps} startedAt={start} live />);
    expect(screen.getByText("Building Docker image")).toBeVisible();
    expect(screen.getByText(detail)).toBeVisible();

    for (const stage of ["mcp__server", "agentflow__runtime"]) {
      const nextDetail = `Running Dockerfile stage ${stage} step 2/2`;
      steps = mergeActivity(steps, [{ data: { ...build, detail: nextDetail } }]);
      view.rerender(<ReplyTimeline steps={steps} startedAt={start} live />);
      expect(screen.getAllByText("Building Docker image")).toHaveLength(1);
      expect(screen.getByText(nextDetail)).toBeVisible();
      expect(screen.queryByText(detail)).toBeNull();
      detail = nextDetail;
    }

    const done = mergeActivity(steps, [{ data: { kind: "toolDone", id: "build", at: finish } }]);
    view.rerender(<ReplyTimeline steps={done} startedAt={start} live />);
    expect(screen.getByText("Built Docker image")).toBeVisible();
  });

  test("the running round lists every step and folds once it finishes", async () => {
    const steps = [
      { id: "t1", kind: "text", text: "First inspect the frontend code for the clarification panel." },
      tool("a", "grep -rn ModelPicker src"),
      tool("b", "npm test", { finishedAt: null }),
    ];
    const view = render(
      <ReplyTimeline steps={steps} startedAt={start} finishedAt={finish} live />,
    );
    // The progress note sits in the conversation, not inside a fold.
    expect(screen.getByText("First inspect the frontend code for the clarification panel.")).toBeVisible();
    // Like Codex, the running round has no title; its steps scroll in a box
    // that follows the newest one.
    expect(screen.queryByText("Running commands")).toBeNull();
    expect(screen.getByText("grep -rn ModelPicker src")).toBeInTheDocument();
    expect(screen.getByText("Running")).toBeInTheDocument();
    expect(
      view.container.querySelector('.execution-scroll[data-follow="true"]'),
    ).not.toBeNull();
    // A finished command that took a while says so in its row.
    expect(screen.getByText("Ran in 1m 5s")).toBeInTheDocument();

    const done = [
      ...steps.slice(0, 2),
      tool("b", "npm test", { failed: true }),
      { id: "t2", kind: "text", text: "Conclusion" },
    ];
    view.rerender(
      <ReplyTimeline steps={done} startedAt={start} finishedAt={finish} />,
    );
    // A finished reply folds the whole process into its elapsed time.
    expect(screen.getByText(/Processed in /)).toBeInTheDocument();
    expect(screen.queryByText("First inspect the frontend code for the clarification panel.")).toBeNull();
    expect(screen.queryByText("grep -rn ModelPicker src")).toBeNull();

    // Opening it shows every note and step, each round expanded.
    const user = userEvent.setup();
    await user.click(screen.getByText(/Processed in /));
    expect(screen.getByText("First inspect the frontend code for the clarification panel.")).toBeInTheDocument();
    expect(screen.getByText("Ran commands")).toBeInTheDocument();
    expect(screen.getByText("grep -rn ModelPicker src")).toBeInTheDocument();
    expect(screen.getByText("npm test")).toBeInTheDocument();
    // An opened round scrolls inside a fixed height, without following.
    expect(
      view.container.querySelector(".execution-group-body .execution-scroll"),
    ).not.toBeNull();

    // Folding a round keeps its failures visible.
    await user.click(screen.getByText("Ran commands"));
    expect(screen.queryByText("grep -rn ModelPicker src")).toBeNull();
    expect(screen.getByText("1 step failed")).toBeInTheDocument();
    expect(screen.getByText("npm test")).toBeInTheDocument();
  });

  test("a new paragraph closes the previous round while still streaming", () => {
    const steps = [
      { id: "t1", kind: "text", text: "Step 1" },
      tool("a", "pwd"),
      tool("b", "ls"),
      { id: "t2", kind: "text", text: "Step 2" },
      tool("c", "cat a.js", { finishedAt: null }),
    ];
    render(<ReplyTimeline steps={steps} startedAt={start} live />);
    expect(screen.getByText("Ran commands")).toBeInTheDocument();
    expect(screen.queryByText("pwd")).toBeNull();
    // A round with one step is shown as that step.
    expect(screen.getByText("cat a.js")).toBeInTheDocument();
    expect(screen.getByText(/Processing/)).toBeInTheDocument();
  });

  test("the elapsed time and its line head the reply, running or finished", () => {
    const steps = [
      { id: "t1", kind: "text", text: "Step 1" },
      tool("a", "pwd", { finishedAt: null }),
    ];
    const order = (container) =>
      [...container.querySelectorAll(".execution-summary-row, .reply-divider, .execution-body")]
        .map((el) => el.className.split(" ")[0]);
    const view = render(<ReplyTimeline steps={steps} startedAt={start} live />);
    expect(order(view.container)).toEqual([
      "execution-summary-row",
      "reply-divider",
      "execution-body",
    ]);
    view.rerender(
      <ReplyTimeline
        steps={[...steps.slice(0, 1), tool("a", "pwd"), { id: "t2", kind: "text", text: "Conclusion" }]}
        startedAt={start}
        finishedAt={finish}
      />,
    );
    // The line stays visible under the folded elapsed time.
    const divider = view.container.querySelector("summary .reply-divider");
    expect(divider).not.toBeNull();
    expect(divider.previousElementSibling.className).toBe("execution-summary-row");
  });

  test("history without progress notes opens as one round", async () => {
    const steps = [
      { id: "th", kind: "thinking", text: "Analyze", startedAt: start, finishedAt: finish },
      tool("a", "pwd"),
      { id: "r", kind: "tool", tool: "Read", detail: "/tmp/a.js", startedAt: start, finishedAt: finish },
    ];
    render(<ActivityTrace steps={steps} startedAt={start} finishedAt={finish} />);
    expect(screen.queryByText("Ran commands, Read files")).toBeNull();
    await userEvent.setup().click(screen.getByText(/Processed in /));
    expect(screen.getByText("Ran commands, Read files")).toBeInTheDocument();
    expect(screen.getByText("pwd")).toBeInTheDocument();
  });

  test("a round that only thought folds into one line while running", async () => {
    const steps = [
      { id: "th", kind: "thinking", text: "The user picked option A", startedAt: start, finishedAt: finish },
      { id: "t1", kind: "text", text: "Okay, proceeding with option A." },
      tool("a", "pwd", { finishedAt: null }),
    ];
    render(<ReplyTimeline steps={steps} startedAt={start} live />);
    expect(screen.getByText("Thought")).toBeInTheDocument();
    expect(screen.queryByText("The user picked option A")).toBeNull();
    await userEvent.setup().click(screen.getByText("Thought"));
    expect(screen.getByText("The user picked option A")).toBeInTheDocument();
  });
});
