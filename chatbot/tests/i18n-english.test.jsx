import React, { createRef } from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeAll, expect, test, vi } from "vitest";
import MessageHistory from "../src/MessageHistory.jsx";
import ArtifactPanel from "../src/ArtifactPanel.jsx";
import ChangesPanel from "../src/ChangesPanel.jsx";
import { ReplyTimeline } from "../src/ActivityTrace.jsx";
import NativeApprovalPanel from "../src/NativeApprovalPanel.jsx";
import { ArtifactPreview, RichContent } from "../src/RichContent.jsx";
import { sessionName } from "../src/session-status.js";
import HarnessSelect from "../src/HarnessSelect.jsx";
import { AgentBrowserLinks } from "../src/agent-browser-links.js";
import { approvalWaitReason, loopRunStatusLabel } from "../src/runs.js";
import { conversationSandboxOptions } from "../src/SandboxPicker.jsx";
import { EXECUTORS } from "../src/engines.js";
import { api, projectPickerOptions, restoreStream, UNJOINED_PROJECTS_SECTION } from "../src/api.js";
import { activityFace } from "../src/activity.js";

// Each name and message below is English-native, and user/model content
// stays untouched.
const HAN = /[\u4e00-\u9fff]/;
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeAll(() => {
  document.documentElement.dataset.lang = "en";
  for (const file of ["i18n-en.js", "i18n.js"]) {
    window.eval(readFileSync(path.resolve(process.cwd(), "../web", file), "utf8"));
  }
});

test("English shim helpers report en and return English copy untouched", () => {
  expect(window.lfLang()).toBe("en");
  expect(window.lfT("a", "b")).toBe("b");
  expect(window.lfTranslate("English text")).toBe("English text");
  expect(window.lfTranslateExact("English text")).toBe("English text");
});

test("API requests and gateway errors use the workbench language", async () => {
  const fetch = vi.fn(async () => ({
    ok: false,
    status: 503,
    json: async () => { throw new SyntaxError("Invalid JSON"); },
  }));
  vi.stubGlobal("fetch", fetch);
  try {
    await expect(api("/api/health")).rejects.toThrow("Request failed (HTTP 503).");
    expect(fetch).toHaveBeenCalledWith("/api/health", expect.objectContaining({
      headers: expect.objectContaining({ "X-Orqestra-Language": "en" }),
    }));
  } finally {
    vi.unstubAllGlobals();
  }
});

test("English approvals keep configured names in the card, trace and tooltip", async () => {
  const startedAt = "2026-01-01T00:00:00Z";
  const item = {
    id: "approval-1",
    tool: "New chat",
    summary: "HTTP write request · New chat (1 hidden field: token)",
    input: { arguments: { token: "[redacted]" } },
    createdAt: startedAt,
  };
  const step = { id: "tool-1", kind: "tool", tool: item.tool, startedAt };
  const expected = "HTTP write request · New chat (1 hidden field: token)";
  const { container } = render(
    <>
      <NativeApprovalPanel approvals={{ items: [item] }} />
      <ReplyTimeline steps={[step]} approvals={[item]} startedAt={startedAt} live />
      <ReplyTimeline steps={[{ ...step, tool: "other" }]} approvals={[item]} startedAt={startedAt} live />
      <ReplyTimeline steps={[]} approvals={[item]} startedAt={startedAt} live />
    </>,
  );
  await settle();
  expect(window.lfTranslate(expected)).toBe(expected);
  expect(container.querySelector(".native-approval-summary")).toHaveTextContent(expected);
  expect(container.querySelector(".native-approval-kind")).toHaveTextContent("External MCP write");
  expect(container.querySelector(".native-approval-tool")).toHaveAttribute("title", item.tool);
  expect(container.querySelector(".execution-step-badge")).toHaveAttribute("title", expected);
  expect(container.querySelector(".execution-waiting")).toHaveTextContent(`Awaiting approval: ${expected}`);
  expect(container.querySelector(".execution-current-text")).toHaveTextContent(`Awaiting approval: ${expected}`);
});

test("the message list renders English reply status while keeping user and model text", async () => {
  const start = "2026-01-01T00:00:00Z";
  const { container } = render(
    <MessageHistory
      messages={[{ role: "user", content: "Cancel" }, { role: "assistant", content: "Save" }]}
      scroll={createRef()}
      follow={{ current: true }}
      renderMessage={(message, index) => (
        <article key={index} data-message-index={index}>
          {message.role === "user" ? (
            <div className="user-bubble" data-i18n-skip="">{message.content}</div>
          ) : (
            <>
              <ReplyTimeline
                steps={[{ id: "a", kind: "tool", tool: "Bash", detail: "echo Save", startedAt: start }]}
                startedAt={start}
                live
                approvals={[{ id: "ap", actorId: 1, tool: "Bash", summary: "git push", input: {}, createdAt: start }]}
              />
              <RichContent message={message.content} />
            </>
          )}
        </article>
      )}
    />,
  );
  await settle();
  expect(container.querySelector(".user-bubble").textContent).toBe("Cancel");
  expect(container.querySelector(".markdown").textContent.trim()).toBe("Save");
  expect(container.querySelector(".execution-step-target").textContent).toBe("echo Save");
  expect(container.querySelector(".execution-body").getAttribute("aria-label")).not.toMatch(HAN);
  expect(container.querySelector(".live-elapsed").textContent).toMatch(/^Awaiting approval/);
});

test("live and saved traces render English thinking controls and retain original details", async () => {
  const startedAt = "2026-01-01T00:00:00Z";
  const finishedAt = "2026-01-01T00:00:03Z";
  const thinking = { id: "thought", kind: "thinking", text: 'The user wrote "Hello".', startedAt };
  const { container, rerender } = render(
    <ReplyTimeline steps={[thinking]} startedAt={startedAt} live />,
  );
  expect(screen.getAllByText("Thinking")).toHaveLength(2);
  rerender(<ReplyTimeline
    steps={[{ ...thinking, finishedAt }]}
    startedAt={startedAt}
    finishedAt={finishedAt}
    outcome="completed"
  />);
  await userEvent.setup().click(screen.getByText("Reply completed"));
  expect(screen.getAllByText("Thought")).toHaveLength(2);
  const execution = container.querySelector(".execution-body");
  expect(execution).toHaveAttribute("aria-label", "Activity");
  const row = execution.querySelector(".execution-item");
  await userEvent.setup().click(within(row).getByText("Thought"));
  expect(await within(row).findByText("Duration: 3s")).toBeInTheDocument();
  expect(row.querySelector(".execution-thought .markdown")).toHaveTextContent(thinking.text);
});

test.each([
  "Connected to the model. Thinking…",
  "Submitting the reply…",
  "Continuing the remaining steps…",
  "The workspace failed to start. This reply is continuing in platform mode.",
  "The conversation is nearing its context limit. Earlier messages were condensed and the session restarted so the reply can continue.",
  "Some activity details were omitted because they exceeded the storage limit.",
  "Adjusting to the requested 1 page…",
  "Adjusting to the requested 3 pages…",
])("restoring a live reply preserves English status %s", async (text) => {
  const startedAt = "2026-01-01T00:00:00Z";
  const { activity } = restoreStream({ activity: [{ kind: "status", text, at: startedAt }] });

  const { container } = render(<>
    <h1 id="issueDetailTitle">{text}</h1>
    <ReplyTimeline steps={activity} startedAt={startedAt} live />
  </>);
  await settle();

  expect(container.querySelector(".execution-current-text")).toHaveTextContent(text);
  expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(text);
  expect(activityFace(activity[0], false).busy).toBe(text);
});

test("the artifact panel renders English controls and keeps file names and content", async () => {
  const file = { id: "f1", kind: "file", name: "Save", content: "Cancel", source: "Conversation attachment" };
  const chat = { session: { id: "s1", projectId: "p1", messages: [] }, projectId: "p1", projects: [] };
  const panel = (selected) => (
    <ArtifactPanel artifacts={[file]} runs={[]} selected={selected} setSelected={vi.fn()} chat={chat} onClose={vi.fn()} open view="artifacts" />
  );
  const { container, rerender } = render(panel(null));
  await settle();
  const aside = container.querySelector("#conversation-artifacts");
  expect(aside.getAttribute("aria-label")).not.toMatch(HAN);
  expect(container.querySelector('input[type="search"]').getAttribute("placeholder")).not.toMatch(HAN);
  expect(container.querySelector(".artifact-file-row strong").textContent).toBe("Save");
  expect(container.querySelector(".artifact-section h3").textContent).not.toMatch(HAN);

  rerender(panel(file));
  await settle();
  expect(container.querySelector(".artifact-preview-file-name").textContent.trim()).toBe("Save");
  expect(container.querySelector("pre.artifact-source").textContent).toBe("Cancel");
  expect(container.querySelector('[aria-label="Download file"]')).not.toBeNull();
});

function artifactPanel(overrides = {}) {
  const chat = { session: { id: "s1", projectId: "p1", messages: [] }, projectId: "p1", projects: [] };
  return (
    <ArtifactPanel
      artifacts={[]}
      runs={[]}
      selected={null}
      setSelected={vi.fn()}
      chat={chat}
      onClose={vi.fn()}
      {...overrides}
    />
  );
}

test("the English artifacts panel explains an empty conversation and disables unavailable workspace tabs", async () => {
  render(artifactPanel());
  const panel = await screen.findByRole("complementary", { name: "Conversation artifacts" });
  const inside = within(panel);
  expect(inside.getByText("No artifacts yet.")).toBeInTheDocument();
  expect(inside.getByText("Documents, images, code files, and LOOP deliverables from this conversation will appear here.")).toBeInTheDocument();
  expect(inside.getByRole("tab", { name: "Artifacts 0" })).toHaveAttribute("aria-selected", "true");
  for (const name of ["Changes 0", "Browser", "IDE"]) {
    expect(inside.getByRole("tab", { name })).toBeDisabled();
    expect(inside.getByRole("tab", { name })).toHaveAttribute("title", "This conversation does not have a workspace yet");
  }
  expect(panel.textContent).not.toMatch(HAN);
});

test("artifact search matches English category labels and uses a distinct empty result", async () => {
  const file = { id: "f1", kind: "file", name: "Save", content: "Cancel", source: "Conversation attachment" };
  render(artifactPanel({ artifacts: [file] }));
  const search = await screen.findByRole("searchbox", { name: "Search artifacts" });
  fireEvent.change(search, { target: { value: "Files" } });
  expect(screen.getByText("Save")).toBeInTheDocument();
  expect(screen.getByText("1 result")).toBeInTheDocument();
  fireEvent.change(search, { target: { value: "missing artifact" } });
  expect(screen.getByText("No matching artifacts.")).toBeInTheDocument();
  expect(screen.getByText("0 results")).toBeInTheDocument();
  expect(screen.queryByText("No artifacts yet.")).toBeNull();
  fireEvent.click(await screen.findByRole("button", { name: "Clear artifact search" }));
  expect(search).toHaveValue("");
  expect(screen.getByText("Save")).toBeInTheDocument();
});

test("an English artifact preview distinguishes a pending download from a loaded empty file", async () => {
  let complete;
  const response = new Promise((resolve) => { complete = resolve; });
  vi.stubGlobal("fetch", vi.fn(() => response));
  try {
    render(<ArtifactPreview artifact={{ id: "empty", name: "empty.csv", mimeType: "text/csv", url: "/empty.csv" }} />);
    expect(screen.getByRole("status")).toHaveTextContent("Loading preview…");
    complete({ ok: true, text: async () => "" });
    expect(await screen.findByText("This file is empty.")).toBeInTheDocument();
    expect(screen.queryByRole("status")).toBeNull();
  } finally {
    vi.unstubAllGlobals();
  }
});

test("product controls inside English Markdown preserve user text and link targets", () => {
  const open = vi.fn();
  render(
    <AgentBrowserLinks.Provider value={open}>
      <RichContent message={[
        "[Save](https://example.com)",
        "[Refund page](http://localhost:5173/)",
        "![Refund screenshot](https://images.example.org/refunds.png)",
        "```csv\nRefund,90\n```",
      ].join("\n\n")} />
    </AgentBrowserLinks.Provider>,
  );
  expect(screen.getByText("Example address")).toBeInTheDocument();
  expect(screen.getByText("Save")).toBeInTheDocument();
  const preview = screen.getByTitle("Open http://localhost:5173/ in the agent browser");
  expect(preview).toHaveTextContent("Refund page");
  fireEvent.click(preview);
  expect(open).toHaveBeenCalledWith("http://localhost:5173/");
  expect(screen.getByText("Refund screenshot · View in artifacts")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Copy code" })).toBeInTheDocument();
  expect(screen.getByText("Refund,90")).toBeInTheDocument();
});

test.each([
  ["changes", "This conversation has no workspace yet."],
  ["browser", "Ask the assistant to open a workspace or a web page to view and interact with its browser here."],
  ["ide", "Ask the assistant to open a workspace to browse and edit its code in VS Code here."],
])("the English %s panel explains an unavailable workspace", async (view, description) => {
  const { container } = render(artifactPanel({ view }));
  expect(await screen.findByText(description)).toBeInTheDocument();
  expect(container.querySelector("#conversation-artifacts").textContent).not.toMatch(HAN);
});

test("the English changes panel explains when the server cannot read Git", async () => {
  render(<ChangesPanel changes={{
    status: "ready",
    gitUnavailable: true,
    warning: "Git changes and history are unavailable. You can still browse workspace files.",
  }} />);
  await settle();
  expect(screen.getByRole("alert")).toHaveTextContent("Git changes and history are unavailable. You can still browse workspace files.");
  expect(screen.queryByText("No uncommitted workspace changes.")).toBeNull();
});

test("the English browser offline reason passes through unchanged without Han characters", () => {
  const reason = "The agent browser starts automatically when needed. You can also start it now.";
  expect(window.lfTranslate(reason)).toBe(reason);
  expect(reason).not.toMatch(HAN);
});

test("the English LOOP approval explains the gate without altering supplied names or instructions", () => {
  const workflowSnapshot = {
    name: "Refund confirmation",
    nodes: [
      { id: "report", name: "Save" },
      { id: "gate", rejectTo: "report", taskPrompt: "Check the amount" },
      { id: "finish", name: "Publish" },
    ],
  };
  const run = { workflowSnapshot, nodes: { report: { status: "succeeded" } } };
  expect(approvalWaitReason(run, "gate")).toBe(
    "The LOOP “Refund confirmation” is waiting for approval at this step. Review the results from “Save”. Approving continues to “Publish”. Send the work back to “Save” if it needs changes. Approval requirements: Check the amount",
  );
});

test("a conversation still called New chat is product copy, a title someone gave it is not", async () => {
  expect(sessionName({ title: "New chat" })).toBe("");
  expect(sessionName({ title: "New chat", titleEdited: false })).toBe("");
  expect(sessionName({ title: "New chat", titleEdited: true })).toBe("New chat");
  expect(sessionName({ title: "Save" })).toBe("Save");
  expect(sessionName({ title: "New chat", displayTitle: "Fix login" })).toBe("Fix login");
  expect(sessionName({})).toBe("");

  const Row = ({ session }) => {
    const named = sessionName(session);
    return (
      <span key={named ? "named" : "default"} data-i18n-skip={named ? "" : undefined}>
        {named || "New chat"}
      </span>
    );
  };
  const { container, rerender } = render(
    <div>
      <div className="default-row"><Row session={{ title: "New chat", titleEdited: false }} /></div>
      <div className="edited-row"><Row session={{ title: "New chat", titleEdited: true }} /></div>
    </div>,
  );
  await settle();
  expect(container.querySelector(".default-row").textContent).toBe("New chat");
  expect(container.querySelector(".edited-row").textContent).toBe("New chat");
  expect(container.textContent).not.toMatch(HAN);

  // Renaming a default session keeps the user-authored title intact.
  rerender(
    <div>
      <div className="default-row"><Row session={{ title: "Custom title", titleEdited: true }} /></div>
      <div className="edited-row"><Row session={{ title: "New chat", titleEdited: true }} /></div>
    </div>,
  );
  await settle();
  expect(container.querySelector(".default-row").textContent).toBe("Custom title");
});

test("the English shim preserves formatted CLI notices unchanged", () => {
  const notice = "Save is not installed on the platform server. Ask an administrator to install it.";
  expect(window.lfTranslate(notice)).toBe(notice);
});

test("a picker keeps a LOOP name as typed and renders English hints without Han characters", async () => {
  const options = [
    { value: "w-1", label: "Save", asTyped: true, meta: "Cancel" },
    { value: "w-2", label: "Draft", asTyped: true },
  ];
  const { container } = render(<HarnessSelect value="w-1" options={options} onChange={() => {}} />);
  await settle();
  expect(container.querySelector(".harness-select-value").textContent).toBe("Save");
  container.querySelector(".harness-select").click();
  await settle();
  const labels = [...document.querySelectorAll(".harness-select-option-label")].map((node) => node.textContent);
  expect(labels).toEqual(["Save", "Draft"]);
  expect(document.querySelector(".harness-select-option-meta").textContent).toBe("Cancel");
});

test("the composer pickers expose English CLI, model and project copy without Han characters", async () => {
  for (const executor of EXECUTORS) {
    expect(executor.detail, executor.id).not.toMatch(HAN);
    expect(window.lfTranslate(executor.detail)).toBe(executor.detail);
  }
  const projects = [
    { id: "p1", name: "Save", ownerId: 7 },
    { id: "p2", name: "Cancel", ownerId: 7 },
  ];
  const options = projectPickerOptions(projects, { id: 7 }, { projectId: "p1" }, "p1");
  const personal = options.find((option) => option.id === "");
  expect(personal.label).toBe("Personal conversation");
  expect(personal.description).not.toMatch(HAN);
  expect(options.find((option) => option.id === "p2").description).not.toMatch(HAN);
  expect(UNJOINED_PROJECTS_SECTION).not.toMatch(HAN);
  await settle();
});

test("HarnessSelect uses English placeholder and search label", async () => {
  const { container } = render(
    <HarnessSelect value="" searchable options={[{ value: "w-1", label: "Save", asTyped: true }]} onChange={() => {}} />,
  );
  await settle();
  expect(container.querySelector(".harness-select-value").textContent).toBe("Select…");
  container.querySelector(".harness-select").click();
  await settle();
  const search = document.querySelector('input[type="search"]');
  expect(search.getAttribute("aria-label")).toBe("Search options");
  expect(search.getAttribute("placeholder")).toBe("Search…");
});

test("loopRunStatusLabel recognizes manually passed script steps and SandboxPicker uses English Docker sandbox names", () => {
  expect(
    loopRunStatusLabel(
      { status: "succeeded", activity: "Manually passed script to continue downstream" },
      { step: true },
    ),
  ).toBe("Skipped manually");
  expect(
    loopRunStatusLabel(
      { status: "succeeded", activity: "Passed by operator" },
      { step: true },
    ),
  ).toBe("Skipped manually");
  expect(
    loopRunStatusLabel(
      { status: "succeeded", activity: "Step completed" },
      { step: true },
    ),
  ).toBe("Execution finished");

  const opts = conversationSandboxOptions(
    [{ id: "generic-docker", name: "Generic backend container sandbox", driver: "docker", shared: true }],
    { id: "p1" },
  );
  expect(opts.find((o) => o.value === "generic-docker")?.label).toBe("Docker sandbox");
});
