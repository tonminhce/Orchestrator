import React from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, test, vi } from "vitest";
import { mergeActivity, collectSubagents, activityFace, resumeMissed } from "../src/activity.js";
import ArtifactPanel from "../src/ArtifactPanel.jsx";

const events = (...items) => items.map((data, sequence) => ({ data, sequence }));
const at = "2026-01-01T00:00:00Z";

describe("dispatched subagents", () => {
  test("a subagent's steps and report nest under its dispatch", () => {
    const steps = mergeActivity(
      [],
      events(
        { kind: "tool", id: "call-1", tool: "Agent", detail: "Add unit tests", subagent: "role-qa", role: "Test engineer", at },
        { kind: "thinking", text: "Review changes first", parent: "call-1", at },
        { kind: "tool", id: "read-1", tool: "Read", detail: "a.go", parent: "call-1", at },
        { kind: "agentText", text: "Added 3 test cases", full: true, parent: "call-1", at },
        { kind: "toolDone", id: "call-1", agentId: "agent-aaa", at },
        { kind: "answer", text: "Test engineer finished", at },
      ),
    );
    expect(steps.map((step) => step.kind)).toEqual(["tool", "text"]);
    const dispatch = steps[0];
    expect(dispatch.agentId).toBe("agent-aaa");
    expect(dispatch.children.map((step) => step.kind)).toEqual(["thinking", "tool", "text"]);
    expect(dispatch.children[2].text).toBe("Added 3 test cases");
    expect(activityFace(dispatch).done).toBe("Test engineer finished");
  });

  test("a resumed agent keeps one entry across turns", () => {
    const turn = (id, detail, agentId) => ({
      role: "assistant",
      activity: [
        { kind: "tool", id, tool: "Agent", detail, subagent: "role-qa", role: "Test engineer", at },
        { kind: "agentText", text: detail + " Done", parent: id, full: true, at },
        { kind: "toolDone", id, agentId, at },
      ],
    });
    const agents = collectSubagents([turn("c1", "Add unit tests", "agent-aaa"), { role: "user" }, turn("c2", "Add edge cases", "agent-aaa"), turn("c3", "Write docs", "agent-bbb")]);
    expect(agents.map((agent) => [agent.agentId, agent.dispatches.length])).toEqual([
      ["agent-aaa", 2],
      ["agent-bbb", 1],
    ]);
  });

  test("the artifacts list has a Subagents section that opens like a LOOP node", async () => {
    const messages = [
      { role: "user", content: "Add unit tests" },
      {
        role: "assistant",
        activity: [
          { kind: "tool", id: "c1", tool: "Agent", detail: "Add unit tests", input: "Add unit tests for a.go", role: "Test engineer", at },
          { kind: "tool", id: "p1", tool: "Publish artifact", detail: "Test report", parent: "c1", at },
          { kind: "toolDone", id: "p1", parent: "c1", at },
          { kind: "agentText", text: "All test cases passed", parent: "c1", full: true, at },
          { kind: "toolDone", id: "c1", agentId: "agent-aaa", output: "All test cases passed", at },
        ],
      },
    ];
    const report = { id: "a1", name: "Test report", kind: "attachment", source: "Generate with AI" };
    const chat = { session: { id: "s1", projectId: "p1", messages }, projectId: "p1", projects: [] };
    let selected = null;
    const setSelected = vi.fn((value) => (selected = value));
    const panel = () => (
      <div className="chat-shell">
        <ArtifactPanel artifacts={[report]} runs={[]} selected={selected} setSelected={setSelected} chat={chat} onClose={vi.fn()} open />
      </div>
    );
    const view = render(panel());
    // No tab of its own: subagents are a section of the artifacts list.
    expect(screen.queryByRole("tab", { name: /Subagents/ })).toBeNull();
    expect(screen.getByRole("heading", { name: "Subagents" })).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: /Test engineer/ }));
    view.rerender(panel());
    // Like a LOOP node: the task it was given, then its report, once.
    expect(screen.getByRole("tab", { name: /Conversation activity/ })).toBeTruthy();
    expect(screen.getByLabelText("Assigned task").textContent).toContain("Add unit tests for a.go");
    expect(screen.getAllByText("All test cases passed")).toHaveLength(1);
    await userEvent.click(screen.getByRole("tab", { name: /Artifacts 1/ }));
    await userEvent.click(screen.getByRole("button", { name: /Test report/ }));
    expect(setSelected).toHaveBeenLastCalledWith(report);
  });

  test("a subagent runs on the model its dispatch named, else on its reply's", () => {
    const dispatch = (id, extra = {}) => ({ kind: "tool", id, tool: "Agent", detail: id, subagent: "role-qa", ...extra, at });
    const steps = mergeActivity([], events(dispatch("c0"), dispatch("c0", { model: "lite" })));
    expect(steps[0].model).toBe("lite");
    const agents = collectSubagents(
      [
        { role: "assistant", model: "claude-opus-4-5", activity: [dispatch("c1"), { kind: "toolDone", id: "c1", agentId: "agent-aaa", at }] },
        { role: "assistant", model: "claude-opus-4-5", activity: [dispatch("c2", { model: "claude-haiku-4-5", agentId: "agent-aaa" }), { kind: "toolDone", id: "c2", agentId: "agent-aaa", at }] },
        { role: "assistant", activity: [dispatch("c3"), { kind: "toolDone", id: "c3", agentId: "agent-ccc", at }] },
      ],
      [dispatch("c4")],
      "gpt-5",
    );
    expect(agents.map((agent) => [agent.key, agent.model, agent.models])).toEqual([
      ["agent-aaa", "claude-haiku-4-5", { c1: "claude-opus-4-5", c2: "claude-haiku-4-5" }],
      // A reply saved without a model reports none.
      ["agent-ccc", "", {}],
      // A live dispatch runs on the model the running reply was sent with.
      ["c4", "gpt-5", { c4: "gpt-5" }],
    ]);
  });

  test("a subagent shows the model it reported running on", () => {
    const dispatch = (id, extra = {}) => ({ kind: "tool", id, tool: "Agent", detail: id, subagent: "Explore", ...extra, at });
    const ran = (parent, model) => ({ kind: "agentModel", parent, model, at });
    const steps = mergeActivity([], events(dispatch("c1", { model: "lite" }), ran("c1", "hy4flash"), { kind: "text", parent: "c1", text: "done", at }));
    // The report stays out of the subagent's own steps.
    expect(steps[0].ranModel).toBe("hy4flash");
    expect(steps[0].children.map((child) => child.kind)).toEqual(["text"]);
    const agents = collectSubagents(
      [
        {
          role: "assistant",
          model: "deepseek-v4.1-flash",
          activity: [dispatch("c1", { model: "lite" }), ran("c1", "hy4flash"), { kind: "toolDone", id: "c1", agentId: "agent-aaa", at }],
        },
      ],
      // A live subagent that reported before its dispatch event arrived.
      mergeActivity([], events(ran("c2", "deepseek-v4.1-flash-ioa"), dispatch("c2"))),
      "glm-5.3-flash-ioa",
    );
    expect(agents.map((agent) => [agent.key, agent.model])).toEqual([
      ["agent-aaa", "hy4flash"],
      ["c2", "deepseek-v4.1-flash-ioa"],
    ]);
  });

  test("searching the artifacts finds a resumed subagent by an earlier dispatch's model", async () => {
    const dispatch = (id, extra = {}) => ({ kind: "tool", id, tool: "Agent", detail: `Task ${id}`, role: "Test engineer", ...extra, at });
    const messages = [
      { role: "user", content: "Add unit tests" },
      {
        role: "assistant",
        model: "deepseek-v4.1-flash",
        activity: [
          dispatch("c1"), { kind: "agentModel", parent: "c1", model: "hy4flash", at }, { kind: "toolDone", id: "c1", agentId: "agent-aaa", at },
          dispatch("c2", { agentId: "agent-aaa" }), { kind: "agentModel", parent: "c2", model: "glm-5.3-flash-ioa", at }, { kind: "toolDone", id: "c2", agentId: "agent-aaa", at },
        ],
      },
    ];
    const chat = { session: { id: "s1", projectId: "p1", messages }, projectId: "p1", projects: [] };
    render(
      <div className="chat-shell">
        <ArtifactPanel artifacts={[]} runs={[]} selected={null} setSelected={vi.fn()} chat={chat} onClose={vi.fn()} open />
      </div>,
    );
    await userEvent.type(screen.getByRole("searchbox", { name: "Search artifacts" }), "hy4flash");
    expect(screen.getByRole("button", { name: /Test engineer/ })).toBeTruthy();
  });

  test("the Subagent card and its session show the model it ran on", async () => {
    const messages = [
      { role: "user", content: "Add unit tests" },
      {
        role: "assistant",
        model: "claude-opus-4-5",
        activity: [
          { kind: "tool", id: "c1", tool: "Agent", detail: "Add unit tests", input: "Add unit tests for a.go", role: "Test engineer", at },
          { kind: "toolDone", id: "c1", agentId: "agent-aaa", output: "All test cases passed", at },
        ],
      },
    ];
    const chat = { session: { id: "s1", projectId: "p1", messages }, projectId: "p1", projects: [] };
    let selected = null;
    const setSelected = vi.fn((value) => (selected = value));
    const panel = () => (
      <div className="chat-shell">
        <ArtifactPanel artifacts={[]} runs={[]} selected={selected} setSelected={setSelected} chat={chat} onClose={vi.fn()} open />
      </div>
    );
    const view = render(panel());
    const card = screen.getByRole("button", { name: /Test engineer/ });
    expect(card.textContent).toContain("done · Model claude-opus-4-5");
    await userEvent.click(card);
    view.rerender(panel());
    expect(screen.getByLabelText("Model").textContent).toBe("Model · claude-opus-4-5");
    expect(screen.getByText("done · claude-opus-4-5")).toBeTruthy();
  });
});

describe("role deliverables", () => {
  test("collected files show in the Artifacts tab and a missing required one is marked", async () => {
    const messages = [
      { role: "user", content: "Archive" },
      {
        role: "assistant",
        activity: [
          { kind: "tool", id: "c1", tool: "Agent", detail: "Archive", input: "Archive this change", role: "Frontend archiver", at },
          { kind: "agentText", text: "Wrote archive.md", parent: "c1", full: true, at },
          { kind: "toolDone", id: "c1", agentId: "agent-aaa", at },
          { kind: "tool", id: "d0", tool: "Deliverables", detail: "archive.md", text: "Collected deliverable · archive.md", parent: "c1", at },
          { kind: "toolDone", id: "d0", parent: "c1", at },
          { kind: "tool", id: "d1", tool: "Deliverables", detail: "review.md", text: "Missing required deliverable · review.md", parent: "c1", at },
          { kind: "toolDone", id: "d1", parent: "c1", failed: true, at },
        ],
      },
    ];
    const archive = { id: "a1", name: "archive.md", kind: "attachment", source: "Generate with AI", messageIndex: 1 };
    const chat = { session: { id: "s1", projectId: "p1", messages }, projectId: "p1", projects: [] };
    let selected = null;
    const setSelected = vi.fn((value) => (selected = value));
    const panel = () => (
      <div className="chat-shell">
        <ArtifactPanel artifacts={[archive]} runs={[]} selected={selected} setSelected={setSelected} chat={chat} onClose={vi.fn()} open />
      </div>
    );
    const view = render(panel());
    await userEvent.click(screen.getByRole("button", { name: /Frontend archiver/ }));
    view.rerender(panel());
    const tabs = screen.getAllByRole("tab", { name: /Artifacts 2/ });
    await userEvent.click(tabs[tabs.length - 1]);
    expect(screen.getByText("Required deliverable missing")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: /archive\.md/ }));
    expect(setSelected).toHaveBeenLastCalledWith(archive);
  });
});

describe("a resumed role's deliverable", () => {
  const dispatch = (id, extra = {}) => [
    { kind: "tool", id, tool: "Agent", detail: "Archive", role: "Frontend archiver", subagent: "role-fe-archive", ...extra, at },
    { kind: "toolDone", id, agentId: "agent-aaa", at },
    { kind: "tool", id: `d-${id}`, tool: "Deliverables", detail: "archive.md", parent: id, at },
    { kind: "toolDone", id: `d-${id}`, parent: id, at },
  ];
  const first = { id: "a1", name: "archive.md", kind: "attachment", messageIndex: 1 };
  const saved = [
    { role: "user", content: "Archive" },
    { role: "assistant", activity: dispatch("c1") },
  ];
  const render2 = (chat, artifacts) => {
    let selected = { kind: "subagent", agentKey: "agent-aaa" };
    const setSelected = vi.fn((value) => (selected = value));
    render(
      <div className="chat-shell">
        <ArtifactPanel artifacts={artifacts} runs={[]} selected={selected} setSelected={setSelected} chat={chat} onClose={vi.fn()} open />
      </div>,
    );
    return setSelected;
  };

  test("names the reply that holds a dispatch by its stored index on a recent tail", () => {
    const deliverable = (agents) => agents[0].published.find((item) => item.source === "Deliverables");
    expect(deliverable(collectSubagents(saved)).messageIndex).toBe(1);
    // The same two turns as the end of a transcript whose tail starts at 6.
    expect(deliverable(collectSubagents(saved, [], "", 6)).messageIndex).toBe(7);
  });

  test("waits for its own reply instead of opening the older file", async () => {
    const chat = {
      busy: true,
      live: { activity: mergeActivity([], events(...dispatch("c2", { agentId: "agent-aaa" }))) },
      session: { id: "s1", projectId: "p1", messages: [...saved, { role: "user", content: "Add one line" }] },
      projectId: "p1",
      projects: [],
    };
    render2(chat, [first]);
    const tabs = screen.getAllByRole("tab", { name: /Artifacts 1/ });
    await userEvent.click(tabs[tabs.length - 1]);
    // One row for the file, the latest dispatch's, not openable yet.
    expect(screen.getAllByText("archive.md")).toHaveLength(1);
    expect(screen.getByText("Deliverable · Available after the reply finishes")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /archive\.md/ })).toBeNull();
  });

  test("opens the attachment of the reply that holds the dispatch", async () => {
    const second = { id: "a2", name: "archive.md", kind: "attachment", messageIndex: 3 };
    const chat = {
      session: {
        id: "s1",
        projectId: "p1",
        messages: [...saved, { role: "user", content: "Add one line" }, { role: "assistant", activity: dispatch("c2", { agentId: "agent-aaa" }) }],
      },
      projectId: "p1",
      projects: [],
    };
    const setSelected = render2(chat, [first, second]);
    const tabs = screen.getAllByRole("tab", { name: /Artifacts 1/ });
    await userEvent.click(tabs[tabs.length - 1]);
    await userEvent.click(screen.getByRole("button", { name: /archive\.md/ }));
    expect(setSelected).toHaveBeenLastCalledWith(second);
  });
});

describe("a resume that did not take", () => {
  const start = { kind: "tool", id: "c2", tool: "Agent", detail: "Add one line", input: "Add another line", subagent: "role-fe", role: "Frontend", agentId: "agent-aaa", at };
  const saved = [
    { role: "user", content: "x" },
    {
      role: "assistant",
      activity: [
        { kind: "tool", id: "c1", tool: "Agent", detail: "Archive", subagent: "role-fe", role: "Frontend", at },
        { kind: "toolDone", id: "c1", agentId: "agent-aaa", at },
      ],
    },
    { role: "user", content: "Add another line" },
  ];

  test("is flagged when the CLI finishes under another agent", () => {
    const [step] = mergeActivity([], events(start, { kind: "toolDone", id: "c2", agentId: "agent-new", at }));
    expect(step.agentId).toBe("agent-new");
    expect(resumeMissed(step)).toBe(true);
    const [kept] = mergeActivity([], events(start, { kind: "toolDone", id: "c2", agentId: "agent-aaa", at }));
    expect(resumeMissed(kept)).toBe(false);
  });

  test("the open panel follows the dispatch to its new agent", async () => {
    let selected = { kind: "subagent", agentKey: "agent-aaa", dispatchId: "c1" };
    const setSelected = vi.fn((value) => (selected = value));
    const chat = (activity) => ({
      busy: true,
      live: { activity: mergeActivity([], events(...activity)) },
      session: { id: "s1", projectId: "p1", messages: saved },
      projectId: "p1",
      projects: [],
    });
    const panel = (c) => (
      <div className="chat-shell">
        <ArtifactPanel artifacts={[]} runs={[]} selected={selected} setSelected={setSelected} chat={c} onClose={vi.fn()} open />
      </div>
    );
    const view = render(panel(chat([start])));
    expect(screen.getAllByLabelText("Assigned task").map((el) => el.textContent).join("|")).toContain("Add another line");
    view.rerender(panel(chat([start, { kind: "toolDone", id: "c2", agentId: "agent-new", output: "Line added", at }])));
    expect(setSelected).toHaveBeenLastCalledWith(expect.objectContaining({ agentKey: "agent-new", dispatchId: "c2" }));
    view.rerender(panel(chat([start, { kind: "toolDone", id: "c2", agentId: "agent-new", output: "Line added", at }])));
    expect(screen.getByRole("note").textContent).toContain("Could not resume");
    expect(screen.getByLabelText("Assigned task").textContent).toContain("Add another line");
  });
});

describe("a resumed dispatch while it runs", () => {
  test("joins its agent's row at once", () => {
    const saved = [
      {
        role: "assistant",
        activity: [
          { kind: "tool", id: "c1", tool: "Agent", detail: "Trace entrypoints", subagent: "role-fe", role: "Frontend", at },
          { kind: "toolDone", id: "c1", agentId: "agent-aaa", at },
        ],
      },
    ];
    const live = mergeActivity(
      [],
      events({ kind: "tool", id: "c2", tool: "Agent", detail: "Add styles", subagent: "role-fe", role: "Frontend", agentId: "agent-aaa", at }),
    );
    const agents = collectSubagents(saved, live);
    expect(agents).toHaveLength(1);
    expect(agents[0].dispatches.map((step) => step.detail)).toEqual(["Trace entrypoints", "Add styles"]);
    expect(agents[0].dispatches[1].finishedAt).toBeUndefined();
  });
});

describe("an opened new subagent", () => {
  test("stays open when it finishes and gets its agent ID", async () => {
    const start = { kind: "tool", id: "c9", tool: "Agent", detail: "Organize entrypoints", input: "Check chatbot entrypoint", subagent: "role-fe", role: "Frontend", at };
    let selected = null;
    const setSelected = vi.fn((value) => (selected = value));
    const panel = (chat) => (
      <div className="chat-shell">
        <ArtifactPanel artifacts={[]} runs={[]} selected={selected} setSelected={setSelected} chat={chat} onClose={vi.fn()} open />
      </div>
    );
    const running = {
      busy: true,
      live: { activity: mergeActivity([], events(start)) },
      session: { id: "s1", projectId: "p1", messages: [{ role: "user", content: "x" }] },
      projectId: "p1",
      projects: [],
    };
    const view = render(panel(running));
    await userEvent.click(screen.getByRole("button", { name: /Frontend/ }));
    view.rerender(panel(running));
    expect(screen.getByLabelText("Assigned task").textContent).toContain("Check chatbot entrypoint");
    const finished = {
      ...running,
      busy: false,
      live: { activity: [] },
      session: {
        ...running.session,
        messages: [
          { role: "user", content: "x" },
          { role: "assistant", activity: [start, { kind: "toolDone", id: "c9", agentId: "agent-new", output: "Entrypoint is in main.jsx", at }] },
        ],
      },
    };
    view.rerender(panel(finished));
    expect(screen.queryByText("Loading…")).toBeNull();
    expect(screen.getByText("Entrypoint is in main.jsx")).toBeTruthy();
  });
});
