import React from "react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { modelProviderFor } from "../src/ModelProviderIcon";

const chat = {
  user: { id: "u1", loginName: "tester", chineseName: "Test User" },
  users: [{ id: "u1", loginName: "tester", chineseName: "Test User" }],
  projects: [
    { id: "p1", name: "Sample project", ownerId: "u1", members: ["u1"] },
    { id: "p2", name: "Unjoined project", ownerId: "u2", members: [] },
  ],
  models: [
    { id: "m1", name: "GPT-Test", provider: "openai", effort: true },
    { id: "m2", name: "Claude-Test", provider: "anthropic" },
  ],
  sessions: [],
  session: null,
  activeId: null,
  revealId: null,
  projectId: "",
  issueId: "",
  model: "m1",
  effort: "",
  executor: "codebuddy",
  executors: [
    { id: "codebuddy", icon: "sparkles", label: "CodeBuddy", detail: "CodeBuddy" },
    { id: "codex", icon: "terminal", label: "Codex", detail: "Codex" },
  ],
  setExecutor: vi.fn(),
  sponsoredModel: "m1",
  sponsored: false,
  modelCredentialSource: "",
  generation: null,
  live: { answer: "", thinking: "", tools: [], activity: [] },
  error: "",
  ready: true,
  busy: false,
  submitting: false,
  readOnly: false,
  open: vi.fn(),
  newChat: vi.fn(),
  setError: vi.fn(),
  setModel: vi.fn(),
  setEffort: vi.fn(),
  setSession: vi.fn(),
  send: vi.fn(async () => true),
  stop: vi.fn(),
  rename: vi.fn(),
  archive: vi.fn(),
  remove: vi.fn(),
  edit: vi.fn(),
  regenerate: vi.fn(),
  selectProject: vi.fn(async () => true),
  linkIssue: vi.fn(),
  applyDraft: vi.fn(),
  refresh: vi.fn(),
};

vi.mock("../src/useChat.js", () => ({ useChat: () => chat }));
vi.mock("../src/useLocalConversations.js", () => ({
  useLocalConversations: (value) => value,
}));
vi.mock("../src/runs.js", async (original) => ({
  ...(await original()),
  useConversationRuns: () => [],
}));
vi.mock("mermaid", () => ({
  default: { initialize: vi.fn(), render: vi.fn(async () => ({ svg: "<svg />" })) },
}));

import App from "../src/App.jsx";

describe("App", () => {
  test("continues the conversation with its linked requirement unavailable", async () => {
    const original = { activeId: chat.activeId, session: chat.session, projectId: chat.projectId, issueId: chat.issueId, busy: chat.busy };
    const user = userEvent.setup();
    try {
      Object.assign(chat, {
        activeId: "linked-chat",
        projectId: "p1",
        issueId: "deleted-issue",
        session: {
          id: "linked-chat", projectId: "p1", issueId: "deleted-issue", issueUnavailable: true,
          messages: [{ role: "user", content: "Check this requirement" }],
        },
      });
      chat.send.mockClear();
      chat.linkIssue.mockClear();
      chat.linkIssue.mockResolvedValue(true);
      const { rerender } = render(<App />);
      const notice = screen.getByText("The linked requirement is unavailable. You can keep chatting.").closest(".linked-issue-notice");
      expect(notice).toBeInTheDocument();
      expect(notice.closest(".composer-stack")).toBeNull();
      await user.type(screen.getByRole("textbox", { name: "Message" }), "for");
      await user.click(within(notice).getByRole("button", { name: "Link another requirement" }));
      const picker = screen.getByRole("dialog", { name: "Primary requirement" });
      expect(within(picker).getByRole("button", { name: "Unlink" })).toBeInTheDocument();
      expect(within(picker).queryByRole("link")).not.toBeInTheDocument();
      await user.click(within(picker).getByRole("button", { name: "Close" }));
      expect(screen.getByRole("textbox", { name: "Message" })).toHaveValue("for");
      await user.click(within(notice).getByRole("button", { name: "Unlink" }));
      expect(chat.linkIssue).toHaveBeenCalledWith("");
      await user.click(screen.getByRole("button", { name: "Send message" }));
      expect(chat.send).toHaveBeenCalledWith(expect.objectContaining({ text: "for" }));

      chat.busy = true;
      rerender(<App />);
      expect(within(notice).getByRole("button", { name: "Unlink" })).toBeDisabled();
      expect(within(notice).getByRole("button", { name: "Link another requirement" })).toBeDisabled();
    } finally {
      Object.assign(chat, original);
    }
  });

  test("an empty Pi model directory explains the block and links to its own credential", async () => {
    const original = { executor: chat.executor, executors: chat.executors, models: chat.models, model: chat.model, canEnterCustomModel: chat.canEnterCustomModel };
    const parent = { postMessage: vi.fn() };
    const descriptor = Object.getOwnPropertyDescriptor(window, "parent");
    Object.defineProperty(window, "parent", { configurable: true, get: () => parent });
    try {
      Object.assign(chat, { executor: "pi", executors: [{ id: "pi", icon: "terminal", label: "Pi" }], models: [], model: "", canEnterCustomModel: false });
      render(<App />);
      await userEvent.setup().click(screen.getByRole("button", { name: "Select model" }));
      const menu = await screen.findByRole("menu", { name: "Model" });
      expect(within(menu).getByText(/offers no concrete models yet/)).toBeInTheDocument();
      fireEvent.click(within(menu).getByRole("menuitem", { name: "Add a model" }));
      expect(parent.postMessage).toHaveBeenCalledWith({ type: "agentflow-chat-open-view", view: "settings", credential: "agentCli.pi" }, location.origin);
    } finally {
      Object.assign(chat, original);
      if (descriptor) Object.defineProperty(window, "parent", descriptor);
    }
  });

  test("a model ID typed by hand shows without its CLI prefix", () => {
    const original = { executor: chat.executor, executors: chat.executors, models: chat.models, model: chat.model, canEnterCustomModel: chat.canEnterCustomModel };
    try {
      Object.assign(chat, {
        executor: "opencode", executors: [{ id: "opencode", icon: "terminal", label: "OpenCode", detail: "OpenCode" }],
        models: [], model: "opencode:glm-5.3-flash", canEnterCustomModel: true,
      });
      const view = render(<App />);
      expect([...view.container.querySelectorAll(".model-picker-label")].map((el) => el.textContent)).toContain("glm-5.3-flash");
      expect(view.container.textContent).not.toContain("opencode:glm-5.3-flash");
      view.unmount();
    } finally {
      Object.assign(chat, original);
    }
  });

  test("tells the workbench whether the composer is centred (home) or at the bottom (conversation)", () => {
    const parent = { postMessage: vi.fn() };
    const descriptor = Object.getOwnPropertyDescriptor(window, "parent");
    const original = { activeId: chat.activeId, session: chat.session };
    Object.defineProperty(window, "parent", { configurable: true, get: () => parent });
    const layouts = () => parent.postMessage.mock.calls.filter(([m]) => m?.type === "agentflow-chat-layout").map(([m, origin]) => [m.layout, origin]);
    try {
      Object.assign(chat, { activeId: null, session: null });
      const view = render(<App />);
      expect(layouts()).toEqual([["home", location.origin]]);
      Object.assign(chat, { activeId: "s1", session: { id: "s1", messages: [{ role: "user", content: "hi" }] } });
      view.rerender(<App />);
      expect(layouts()).toEqual([["home", location.origin], ["conversation", location.origin]]);
      Object.assign(chat, { activeId: "s2", session: { id: "s2", messages: [{ role: "user", content: "hi" }] } });
      view.rerender(<App />);
      expect(layouts()).toHaveLength(2);
      Object.assign(chat, { activeId: null, session: null });
      view.rerender(<App />);
      expect(layouts().at(-1)).toEqual(["home", location.origin]);
      view.unmount();
    } finally {
      Object.assign(chat, original);
      if (descriptor) Object.defineProperty(window, "parent", descriptor);
      else delete window.parent;
    }
  });

  test("pages the transcript without losing the reading position or original message indexes", () => {
    const original = { activeId: chat.activeId, session: chat.session };
    const messages = Array.from({ length: 85 }, (_, index) => ({
      role: "user", content: "Message " + index,
    }));
    const open = (id, rows) => Object.assign(chat, { activeId: id, session: { id, messages: rows } });
    const more = () => screen.queryByRole("button", { name: "Show earlier messages" });
    open("long", messages.slice(0, 39));
    try {
      const view = render(<App />);
      const rows = () => [...view.container.querySelectorAll("[data-message-index]")];
      expect(rows()).toHaveLength(39);
      expect(more()).toBeNull();
      open("long", messages);
      view.rerender(<App />);
      expect(rows()).toHaveLength(40);
      expect(rows()[0].dataset.messageIndex).toBe("45");
      const scroller = view.container.querySelector(".message-scroll");
      Object.defineProperty(scroller, "scrollHeight", { value: 2000 });
      fireEvent.scroll(scroller, { target: { scrollTop: 100 } });
      open("long", [...messages, { role: "assistant", content: "New reply" }]);
      view.rerender(<App />);
      expect(rows()[0].dataset.messageIndex).toBe("45");
      expect(rows().at(-1)).toHaveTextContent("New reply");
      fireEvent.click(more());
      expect(rows()[0].dataset.messageIndex).toBe("5");
      fireEvent.click(within(rows()[0]).getByRole("button", { name: "Edit message" }));
      expect(within(screen.getByRole("dialog")).getByRole("textbox")).toHaveValue("Message 5");
      fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Close" }));
      fireEvent.click(more());
      expect(rows()).toHaveLength(86);
      expect(more()).toBeNull();
      open("other", messages);
      view.rerender(<App />);
      expect(rows()).toHaveLength(40);
      expect(rows()[0].dataset.messageIndex).toBe("45");
    } finally {
      Object.assign(chat, original);
    }
  });

  test("pauses without showing an intermediate stopping state", () => {
    const previous = { ...chat };
    Object.assign(chat, { activeId: "stopping-chat", busy: true, stopping: true,
      generation: { id: "g-stop", status: "running" },
      session: { id: "stopping-chat", messages: [{ role: "user", content: "Check directory" }] } });
    let view;
    try {
      view = render(<App />);
      expect(screen.queryByText(/Stopping/)).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Stop generating" })).toBeDisabled();
      expect(screen.queryByRole("button", { name: "Send message" })).not.toBeInTheDocument();
      Object.assign(chat, { busy: false, stopping: false, generation: { id: "g-stop", status: "cancelled" } });
      view.rerender(<App />);
      expect(screen.queryByText("Stopping…")).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Send message" })).toBeInTheDocument();
    } finally {
      view?.unmount();
      for (const key of Object.keys(chat)) if (!(key in previous)) delete chat[key];
      Object.assign(chat, previous);
    }
  });
  test("keeps draft approval across a reload and moves it to the saved conversation", async () => {
    const original = { activeId: chat.activeId, session: chat.session };
    const user = userEvent.setup();
    const first = render(<App />);
    await user.click(screen.getByRole("button", { name: "Approval mode" }));
    await user.click(screen.getByRole("menuitemradio", { name: "Approve for me" }));
    expect(screen.getByRole("button", { name: "Approval mode" })).toHaveTextContent("Approve for me");
    first.unmount();
    const reloaded = render(<App />);
    try {
      expect(screen.getByRole("button", { name: "Approval mode" })).toHaveTextContent("Approve for me");
      chat.send.mockImplementationOnce(async ({ onSessionCreated }) => {
        onSessionCreated({ id: "new-session" });
        return true;
      });
      await user.type(screen.getByRole("textbox", { name: "Message" }), "Hello");
      await user.click(screen.getByRole("button", { name: "Send message" }));
      expect(chat.send).toHaveBeenLastCalledWith(expect.objectContaining({ approvalMode: "assisted" }));
      expect(screen.getByRole("button", { name: "Approval mode" })).toHaveTextContent("Ask for approval");
      Object.assign(chat, { activeId: "new-session", session: { id: "new-session", messages: [] } });
      reloaded.rerender(<App />);
      expect(screen.getByRole("button", { name: "Approval mode" })).toHaveTextContent("Approve for me");
    } finally {
      Object.assign(chat, original);
    }
  });
  test.each([
    { name: "moves a downgrade", submitted: "auto", changed: "Ask for approval", saved: "Ask for approval" },
    { name: "moves an upgrade", submitted: "confirm", changed: "Full access", saved: "Full access" },
    { name: "keeps the current tab's approval", submitted: "confirm", otherTab: true, changed: "Full access", saved: "Ask for approval" },
  ])("$name while the first session saves", async ({ submitted, changed, saved, otherTab }) => {
    const original = { activeId: chat.activeId, session: chat.session };
    const user = userEvent.setup();
    const view = render(<App />);
    const select = async (name) => {
      await user.click(screen.getByRole("button", { name: "Approval mode" }));
      await user.click(screen.getByRole("menuitemradio", { name }));
    };
    try {
      if (submitted === "auto") await select("Full access");
      let finish;
      chat.send.mockImplementationOnce(({ onSessionCreated }) => new Promise((resolve) => {
        finish = () => {
          onSessionCreated?.({ id: "new-session" });
          resolve(true);
        };
      }));
      await user.type(screen.getByRole("textbox", { name: "Message" }), "Hello");
      await user.click(screen.getByRole("button", { name: "Send message" }));
      expect(chat.send).toHaveBeenLastCalledWith(expect.objectContaining({ approvalMode: submitted }));
      if (otherTab)
        localStorage.setItem("orqestra.assistant.conversation.u1.approval.new:", JSON.stringify({ mode: "auto" }));
      else
        await select(changed);
      await act(async () => finish());
      expect(screen.getByRole("button", { name: "Approval mode" })).toHaveTextContent(otherTab ? changed : "Ask for approval");
      Object.assign(chat, { activeId: "new-session", session: { id: "new-session", messages: [] } });
      view.rerender(<App />);
      expect(screen.getByRole("button", { name: "Approval mode" })).toHaveTextContent(saved);
    } finally {
      Object.assign(chat, original);
    }
  });
  test("keeps the open conversation's draft when another draft finishes sending", async () => {
    const original = { activeId: chat.activeId, session: chat.session };
    const user = userEvent.setup();
    const view = render(<App />);
    let finish;
    chat.send.mockImplementationOnce(({ onSessionCreated }) => new Promise((resolve) => {
      finish = () => {
        onSessionCreated({ id: "new-session" });
        resolve(true);
      };
    }));
    const input = () => screen.getByRole("textbox", { name: "Message" });
    try {
      await user.type(input(), "Original draft");
      await user.click(screen.getByRole("button", { name: "Send message" }));
      Object.assign(chat, { activeId: "s1", session: { id: "s1", messages: [] } });
      view.rerender(<App />);
      await user.type(input(), "Draft from another conversation");
      await act(async () => finish());
      expect(input()).toHaveValue("Draft from another conversation");
    } finally {
      Object.assign(chat, original);
    }
  });
  test.each([false, true])("keeps a newer draft and its approval distinct from the first send (before save: %s)", async (beforeSave) => {
    const original = { activeId: chat.activeId, session: chat.session, projectId: chat.projectId };
    const user = userEvent.setup();
    const saved = { id: "new-session", projectId: "p1", messages: [] };
    let create, accept, wasSubmittedDraft;
    chat.send.mockImplementationOnce(({ onSessionCreated, isDraftActive }) => new Promise((resolve) => {
      create = () => onSessionCreated(saved);
      accept = () => resolve(true);
      wasSubmittedDraft = isDraftActive;
    }));
    const input = () => screen.getByRole("textbox", { name: "Message" });
    try {
      chat.projectId = "p1";
      const view = render(<App />);
      await user.type(input(), "Original draft");
      await user.click(screen.getByRole("button", { name: "Send message" }));
      if (!beforeSave) {
        await act(async () => create());
        Object.assign(chat, { activeId: saved.id, session: saved });
        view.rerender(<App />);
        Object.assign(chat, { activeId: null, session: null });
        view.rerender(<App />);
      }
      await user.clear(input());
      await user.type(input(), "Another new draft");
      expect(wasSubmittedDraft()).toBe(false);
      await user.click(screen.getByRole("button", { name: "Approval mode" }));
      await user.click(screen.getByRole("menuitemradio", { name: "Full access" }));
      if (beforeSave) await act(async () => create());
      await act(async () => accept());
      expect(input()).toHaveValue("Another new draft");
      expect(JSON.parse(localStorage.getItem("agentflow.native-chat.draft.u1.new:p1")).text).toBe("Another new draft");
      expect(screen.getByRole("button", { name: "Approval mode" })).toHaveTextContent("Full access");
      Object.assign(chat, { activeId: saved.id, session: saved });
      view.rerender(<App />);
      expect(screen.getByRole("button", { name: "Approval mode" })).toHaveTextContent("Ask for approval");
    } finally {
      Object.assign(chat, original);
    }
  });
  test("restores full permission only for the conversation and account that picked it", async () => {
    const original = { activeId: chat.activeId, session: chat.session, user: chat.user };
    const user = userEvent.setup();
    const open = (id) => Object.assign(chat, { activeId: id, session: id && { id, messages: [] } });
    try {
      open("s1");
      const first = render(<App />);
      await user.click(screen.getByRole("button", { name: "Approval mode" }));
      await user.click(screen.getByRole("menuitemradio", { name: "Full access" }));
      open("s2");
      first.rerender(<App />);
      expect(screen.getByRole("button", { name: "Approval mode" })).toHaveTextContent("Ask for approval");
      open(null);
      first.rerender(<App />);
      expect(screen.getByRole("button", { name: "Approval mode" })).toHaveTextContent("Ask for approval");
      first.unmount();

      open("s1");
      const reloaded = render(<App />);
      expect(screen.getByRole("button", { name: "Approval mode" })).toHaveTextContent("Full access");
      await user.type(screen.getByRole("textbox", { name: "Message" }), "Hello");
      await user.click(screen.getByRole("button", { name: "Send message" }));
      expect(chat.send).toHaveBeenLastCalledWith(expect.objectContaining({ approvalMode: "auto" }));
      chat.user = { id: "u2", loginName: "another-user" };
      reloaded.rerender(<App />);
      expect(screen.getByRole("button", { name: "Approval mode" })).toHaveTextContent("Ask for approval");
      await user.type(screen.getByRole("textbox", { name: "Message" }), "New account");
      await user.click(screen.getByRole("button", { name: "Send message" }));
      expect(chat.send).toHaveBeenLastCalledWith(expect.objectContaining({ approvalMode: "confirm" }));
    } finally {
      Object.assign(chat, original);
    }
  });
  test("starts at request approval when the same conversation is bound to a project", async () => {
    const original = { activeId: chat.activeId, session: chat.session, projectId: chat.projectId };
    const user = userEvent.setup();
    const session = { id: "personal-chat", messages: [] };
    try {
      Object.assign(chat, { activeId: session.id, session });
      const view = render(<App />);
      await user.click(screen.getByRole("button", { name: "Approval mode" }));
      await user.click(screen.getByRole("menuitemradio", { name: "Full access" }));
      chat.session = { ...session, projectId: "p1" };
      chat.projectId = "p1";
      view.rerender(<App />);
      expect(screen.getByRole("button", { name: "Approval mode" })).toHaveTextContent("Ask for approval");
      await user.type(screen.getByRole("textbox", { name: "Message" }), "Continue in project");
      await user.click(screen.getByRole("button", { name: "Send message" }));
      expect(chat.send).toHaveBeenLastCalledWith(expect.objectContaining({ approvalMode: "confirm" }));
    } finally {
      Object.assign(chat, original);
    }
  });

  test.each([
    { phase: "navigation", away: true },
    { phase: "in-session retry after reload" },
    { phase: "independently edited original", edited: true },
    { phase: "return to the original during retry", returnDuringRetry: true },
    { phase: "a different prompt in the saved session", differentPrompt: true },
    { phase: "replacing the restored copy", replacesCopy: true },
  ])("retains the first draft on failure and reconciles it after $phase", async ({ away, edited, returnDuringRetry, differentPrompt, replacesCopy }) => {
    const original = { activeId: chat.activeId, session: chat.session, projectId: chat.projectId };
    const user = userEvent.setup();
    const saved = { id: "new-session", messages: [], projectId: "p1" };
    const failedDraft = {
      text: "@Order export Please continue",
      attachments: [{ id: "upload-1", name: "notes.txt", mimeType: "text/plain" }],
      references: [{ type: "issue", id: "i1", name: "Order export", projectId: "p1" }],
    };
    const originKey = "agentflow.native-chat.draft.u1.new:p1";
    localStorage.setItem(originKey, JSON.stringify(failedDraft));
    let create, rejectGeneration;
    chat.send.mockImplementationOnce(({ onSessionCreated }) => new Promise((resolve) => {
      create = () => onSessionCreated(saved);
      rejectGeneration = () => resolve(false);
    }));
    try {
      chat.projectId = "p1";
      let view = render(<App />);
      await user.click(screen.getByRole("button", { name: "Approval mode" }));
      await user.click(screen.getByRole("menuitemradio", { name: "Approve for me" }));
      await user.click(screen.getByRole("button", { name: "Send message" }));
      await act(async () => create());
      chat.session = away ? { id: "other-session", messages: [], projectId: "p1" } : saved;
      chat.activeId = chat.session.id;
      view.rerender(<App />);
      const nextPrompt = "Another message typed in the conversation";
      if (differentPrompt) await user.type(screen.getByRole("textbox", { name: "Message" }), nextPrompt);
      await act(async () => rejectGeneration());
      if (away) {
        Object.assign(chat, { activeId: null, session: null });
        view.rerender(<App />);
      } else {
        view.unmount();
        if (edited) localStorage.setItem(originKey, JSON.stringify({ ...failedDraft, text: "Another draft" }));
        view = render(<App />);
      }
      expect(screen.getByRole("button", { name: "Approval mode" })).toHaveTextContent("Approve for me");
      expect(screen.getByRole("textbox", { name: "Message" })).toHaveValue(differentPrompt ? nextPrompt : failedDraft.text);
      if (replacesCopy) {
        const input = screen.getByRole("textbox", { name: "Message" });
        await user.clear(input);
        await user.type(input, nextPrompt);
      }
      let acceptRetry;
      if (returnDuringRetry) chat.send.mockImplementationOnce(() => new Promise((resolve) => {
        acceptRetry = () => resolve(true);
      }));
      await user.click(screen.getByRole("button", { name: "Send message" }));
      const submitted = differentPrompt ? { text: nextPrompt, attachments: [], references: [] }
        : replacesCopy ? { text: nextPrompt, attachments: failedDraft.attachments } : failedDraft;
      expect(chat.send).toHaveBeenLastCalledWith(expect.objectContaining({ ...submitted, approvalMode: "assisted" }));
      if (!away) {
        Object.assign(chat, { activeId: null, session: null });
        view.rerender(<App />);
        if (acceptRetry) {
          expect(screen.getByRole("textbox", { name: "Message" })).toHaveValue(failedDraft.text);
          await act(async () => acceptRetry());
        }
        const remaining = edited ? "Another draft" : (differentPrompt || replacesCopy) ? failedDraft.text : "";
        expect(screen.getByRole("textbox", { name: "Message" })).toHaveValue(remaining);
        expect(screen.getByRole("button", { name: "Approval mode" })).toHaveTextContent(remaining ? "Approve for me" : "Ask for approval");
      }
    } finally {
      Object.assign(chat, original);
    }
  });

  test("labels a historical model by its ID when it has no catalog entry", () => {
    const original = chat.model;
    try {
      chat.model = "codex:retired-model";
      render(<App />);
      expect(screen.getByRole("button", { name: "Select model" })).toHaveTextContent("codex:retired-model");
    } finally {
      chat.model = original;
    }
  });
  test("waits for the selected conversation before allowing model settings to change", () => {
    const original = { activeId: chat.activeId, session: chat.session };
    const settings = ["CLI", "Select model", "Reasoning effort"];
    try {
      Object.assign(chat, { activeId: "s1", session: null });
      const view = render(<App />);
      for (const name of settings) expect(screen.getByRole("button", { name })).toBeDisabled();
      chat.session = { id: "s1", messages: [] };
      view.rerender(<App />);
      for (const name of settings) expect(screen.getByRole("button", { name })).toBeEnabled();
    } finally {
      Object.assign(chat, original);
    }
  });
  test("regenerates an edited shared branch with the returned main conversation's approval mode", async () => {
    const original = { activeId: chat.activeId, session: chat.session };
    const user = userEvent.setup();
    const main = { id: "sop-main", shared: true, messages: [{ role: "user", content: "Original message" }] };
    const branch = { ...main, id: "sop-branch", parentSessionId: main.id, rootSessionId: main.id };
    const select = async (name) => {
      await user.click(screen.getByRole("button", { name: "Approval mode" }));
      await user.click(screen.getByRole("menuitemradio", { name }));
    };
    try {
      Object.assign(chat, { activeId: main.id, session: main });
      const view = render(<App />);
      await select("Approve for me");
      Object.assign(chat, { activeId: branch.id, session: branch });
      view.rerender(<App />);
      await select("Full access");
      await user.click(screen.getByLabelText("Edit message"));
      const edit = within(screen.getByRole("dialog")).getByRole("textbox");
      await user.clear(edit);
      await user.type(edit, "Edited message");
      chat.edit.mockResolvedValueOnce(main);
      await user.click(screen.getByText("Save and regenerate"));
      expect(chat.regenerate).toHaveBeenLastCalledWith(main, "assisted");
    } finally {
      Object.assign(chat, original);
    }
  });
  test("does not ask for per-command native approval in a working conversation", () => {
    const previous = {...chat};
    Object.assign(chat,{activeId:"workspace-chat",busy:true,session:{id:"workspace-chat",runtimeMode:"workspace",messages:[{role:"user",content:"Check directory"}]}});
    let view;
    try {
      view=render(<App />);
      expect(screen.queryByRole("region",{name:"External writes awaiting approval"})).not.toBeInTheDocument();
    } finally { view?.unmount(); Object.assign(chat,previous); }
  });
  test("offers execution machine selection on the home page and moves it into the conversation header", async () => {
    const previous = { ...chat };
    const selectMachine = vi.fn();
    Object.assign(chat, {
      machinesReady: true, defaultRunnerId: "mac", machines: [{ id: "mac", name: "Dev Mac", status: "online" }],
      selectMachine, refreshMachines: vi.fn(),
    });
    const user = userEvent.setup();
    let view;
    try {
      view = render(<App />);
      let trigger = screen.getByRole("button", { name: "Runner: Dev Mac" });
      expect(trigger.closest(".composer-context")).not.toBeNull();
      trigger.getBoundingClientRect = () => ({ top: 500, bottom: 528, left: 200, right: 400, width: 200, height: 28 });
      await user.click(trigger);
      await user.click(screen.getByRole("option", { name: /Orqestra cloud/ }));
      expect(selectMachine).toHaveBeenCalledWith("");
      Object.assign(chat, { activeId: "s1", session: { id: "s1", messages: [] } });
      view.rerender(<App />);
      expect(screen.getAllByRole("button", { name: "Runner: Dev Mac" })).toHaveLength(1);
      chat.session.messages = [{ role: "user", content: "Check project" }];
      chat.session.executionTarget = {pool:"runner",runnerId:"mac"};
      view.rerender(<App />);
      expect(screen.queryByRole("button", { name: "Runner: Dev Mac" })).not.toBeInTheDocument();
      expect(screen.getByText("Dev Mac").closest(".header-actions")).not.toBeNull();
    } finally {
      view?.unmount();
      for (const key of Object.keys(chat)) if (!(key in previous)) delete chat[key];
      Object.assign(chat, previous);
    }
  });

  test("hides environments by default and remembers each user's advanced preference", async () => {
    const previous = { ...chat };
    const selectSandbox = vi.fn();
    Object.assign(chat, { projectId: "p1", sandboxProfileId: "business", sandboxes: [], selectSandbox });
    const user = userEvent.setup();
    let view = render(<App />);
    expect(screen.queryByRole("button", { name: /^Sandbox:/ })).not.toBeInTheDocument();
    await user.click(screen.getByLabelText("Add"));
    await user.click(screen.getByRole("menuitem", { name: "Advanced settings" }));
    await user.click(screen.getByRole("button", { name: /^Advanced runtime options/ }));
    await user.click(screen.getByRole("option", { name: "Show", exact: true }));
    await user.click(screen.getByRole("button", { name: "Done", exact: true }));
    const environment = screen.getByRole("button", { name: /^Sandbox:/ });
    expect(environment.closest(".composer-context")).toContainElement(screen.getByLabelText("Select project"));
    expect(environment.closest(".composer-toolbar")).toBeNull();
    view.unmount();
    view = render(<App />);
    expect(screen.getByRole("button", { name: /^Sandbox:/ })).toBeInTheDocument();
    view.unmount();
    Object.assign(chat, { user: { ...chat.user, id: "another-user" } });
    view = render(<App />);
    expect(screen.queryByRole("button", { name: /^Sandbox:/ })).not.toBeInTheDocument();
    expect(selectSandbox).not.toHaveBeenCalled();
    expect(chat.sandboxProfileId).toBe("business");
    view.unmount();
    Object.assign(chat, previous);
  });

  beforeEach(() => {
    vi.clearAllMocks();
    history.replaceState({}, "", "/");
  });

  test("a requirement handed over by the workbench opens @-mentioned in a new conversation", async () => {
    const previous = { ...chat };
    const originalFetch = globalThis.fetch;
    const issues = {
      i1: { id: "i1", title: "Profile badge", projectId: "p1" },
      i2: { id: "i2", title: "Export report", projectId: "p1" },
    };
    globalThis.fetch = vi.fn(async (path) => ({
      ok: true,
      status: 200,
      json: async () => ({ issue: issues[decodeURIComponent(String(path).split("/").pop())] }),
    }));
    Object.assign(chat, { projectId: "p1", startProjectDraft: vi.fn() });
    history.replaceState({}, "", "/?projectId=p1&mentionIssue=i1");
    let view;
    try {
      view = render(<App />);
      const box = screen.getByRole("textbox");
      await waitFor(() => expect(box.value).toBe("@Profile badge "));
      expect(screen.getByLabelText("Remove reference Profile badge")).toBeInTheDocument();
      expect(globalThis.fetch).toHaveBeenCalledWith("/api/issues/i1", expect.anything());
      expect(new URLSearchParams(location.search).has("mentionIssue")).toBe(false);

      window.dispatchEvent(new MessageEvent("message", {
        data: { type: "agentflow-chat-mention-issue", issueId: "i2", projectId: "p1" },
        origin: location.origin,
        source: window.parent,
      }));
      expect(chat.startProjectDraft).toHaveBeenCalledWith("p1");
      await waitFor(() => expect(box.value).toBe("@Export report "));
      expect(screen.queryByLabelText("Remove reference Profile badge")).not.toBeInTheDocument();
      expect(screen.getByLabelText("Remove reference Export report")).toBeInTheDocument();
    } finally {
      view?.unmount();
      globalThis.fetch = originalFetch;
      Object.assign(chat, previous);
      delete chat.startProjectDraft;
      localStorage.clear();
    }
  });

  test.each([
    ["zh", "Help me clarify this requirement."],
    ["en", "Help me clarify this requirement."],
  ])("create-and-clarify uses the %s prompt and preserves the requirement title", async (lang, prompt) => {
    const previous = { ...chat };
    const originalFetch = globalThis.fetch;
    const originalTranslate = window.lfTranslate;
    if (lang === "en") {
      window.lfTranslate = (text) => text === "Help me clarify this requirement." ? prompt : text;
    }
    const issues = {
      i1: { id: "i1", title: "Export CSV", projectId: "p1" },
      i2: { id: "i2", title: "Filter criteria", projectId: "p1" },
    };
    globalThis.fetch = vi.fn(async (path) => ({
      ok: true,
      status: 200,
      json: async () => ({ issue: issues[decodeURIComponent(String(path).split("/").pop())] }),
    }));
    Object.assign(chat, { projectId: "p1", startProjectDraft: vi.fn() });
    history.replaceState({}, "", "/?projectId=p1&mentionIssue=i1&mentionIntent=clarify");
    let view;
    try {
      view = render(<App />);
      const box = screen.getByRole("textbox");
      await waitFor(() => expect(box.value).toBe(`@Export CSV ${prompt}`));
      expect(new URLSearchParams(location.search).has("mentionIssue")).toBe(false);
      expect(new URLSearchParams(location.search).has("mentionIntent")).toBe(false);

      window.dispatchEvent(new MessageEvent("message", {
        data: { type: "agentflow-chat-mention-issue", issueId: "i2", projectId: "p1", intent: "clarify" },
        origin: location.origin,
        source: window.parent,
      }));
      await waitFor(() => expect(box.value).toBe(`@Filter criteria ${prompt}`));
    } finally {
      view?.unmount();
      globalThis.fetch = originalFetch;
      window.lfTranslate = originalTranslate;
      Object.assign(chat, previous);
      delete chat.startProjectDraft;
      localStorage.clear();
    }
  });

  test("a requirement handoff keeps the project's unsent new-conversation draft", async () => {
    const previous = { ...chat };
    const originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ issue: { id: "i3", title: "Order export", projectId: "p1" } }),
    }));
    Object.assign(chat, { projectId: "p1", startProjectDraft: vi.fn() });
    const owner = chat.user?.id || "guest";
    const projectDraftKey = `agentflow.native-chat.draft.${owner}.new:p1`;
    const projectDraft = JSON.stringify({
      text: "Half-written question",
      attachments: [{ id: "att-1", name: "spec.pdf", type: "application/pdf", size: 12 }],
      references: [],
    });
    localStorage.setItem(projectDraftKey, projectDraft);
    history.replaceState({}, "", "/?projectId=p1&mentionIssue=i3");
    let view;
    try {
      view = render(<App />);
      const box = screen.getByRole("textbox");
      await waitFor(() => expect(box.value).toBe("@Order export "));
      expect(screen.queryByText("spec.pdf")).not.toBeInTheDocument();
      expect(localStorage.getItem(projectDraftKey)).toBe(projectDraft);
      // The draft is saved by an effect that runs after the mention renders;
      // on a slow runner the box can already show it while storage does not.
      await waitFor(() => {
        const issueDraft = JSON.parse(localStorage.getItem(`agentflow.native-chat.draft.${owner}.issue:i3`));
        expect(issueDraft.references).toEqual([{ type: "issue", id: "i3", name: "Order export", projectId: "p1" }]);
      });

      fireEvent.change(box, { target: { value: "@Order export Let's discuss scope first" } });
      window.dispatchEvent(new MessageEvent("message", {
        data: { type: "agentflow-chat-mention-issue", issueId: "i3", projectId: "p1" },
        origin: location.origin,
        source: window.parent,
      }));
      await waitFor(() => expect(globalThis.fetch).toHaveBeenCalledTimes(2));
      expect(box.value).toBe("@Order export Let's discuss scope first");
    } finally {
      view?.unmount();
      globalThis.fetch = originalFetch;
      Object.assign(chat, previous);
      delete chat.startProjectDraft;
      localStorage.clear();
    }
  });

  test("a requirement moved to another project starts with request approval", async () => {
    const original = { projectId: chat.projectId, projects: chat.projects };
    const fetchBefore = globalThis.fetch;
    const user = userEvent.setup();
    vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame"] });
    globalThis.fetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ issue: { id: "moved-issue", title: "Migrated requirement", projectId: chat.projectId } }),
    }));
    try {
      chat.projects = original.projects.map((project) => ({ ...project, members: ["u1"] }));
      chat.projectId = "p1";
      history.replaceState({}, "", "/?projectId=p1&mentionIssue=moved-issue");
      const first = render(<App />);
      await waitFor(() => expect(screen.getByRole("textbox", { name: "Message" })).toHaveValue("@Migrated requirement "));
      await user.click(screen.getByRole("button", { name: "Approval mode" }));
      // The handoff's focus request can run after the user opens the menu.
      act(() => { vi.advanceTimersToNextFrame(); });
      await user.click(screen.getByRole("menuitemradio", { name: "Full access" }));
      first.unmount();

      chat.projectId = "p2";
      history.replaceState({}, "", "/?projectId=p2&mentionIssue=moved-issue");
      render(<App />);
      await waitFor(() => expect(screen.getByRole("textbox", { name: "Message" })).toHaveValue("@Migrated requirement "));
      expect(screen.getByRole("button", { name: "Approval mode" })).toHaveTextContent("Ask for approval");
      await user.click(screen.getByRole("button", { name: "Send message" }));
      expect(chat.send).toHaveBeenLastCalledWith(expect.objectContaining({ approvalMode: "confirm" }));
    } finally {
      vi.useRealTimers();
      globalThis.fetch = fetchBefore;
      Object.assign(chat, original);
      history.replaceState({}, "", "/");
    }
  });

  test("leaving a requirement handoff before its details load cancels the mention", async () => {
    const previous = { ...chat };
    const originalFetch = globalThis.fetch;
    let resolveIssue;
    globalThis.fetch = vi.fn(() => new Promise((resolve) => {
      resolveIssue = () => resolve({
        ok: true,
        status: 200,
        json: async () => ({ issue: { id: "i4", title: "Slow requirement", projectId: "p1" } }),
      });
    }));
    Object.assign(chat, { projectId: "p1", startProjectDraft: vi.fn() });
    const owner = chat.user?.id || "guest";
    const projectDraftKey = `agentflow.native-chat.draft.${owner}.new:p1`;
    const projectDraft = JSON.stringify({ text: "Previous draft", attachments: [], references: [] });
    localStorage.setItem(projectDraftKey, projectDraft);
    history.replaceState({}, "", "/?projectId=p1&mentionIssue=i4");
    let view;
    try {
      view = render(<App />);
      await waitFor(() => expect(globalThis.fetch).toHaveBeenCalledTimes(1));
      fireEvent.keyDown(window, { key: "O", ctrlKey: true, shiftKey: true });
      expect(chat.newChat).toHaveBeenCalled();
      const box = screen.getByRole("textbox");
      await waitFor(() => expect(box.value).toBe("Previous draft"));
      resolveIssue();
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(box.value).toBe("Previous draft");
      expect(globalThis.fetch).toHaveBeenCalledTimes(1);
      expect(localStorage.getItem(projectDraftKey)).toBe(projectDraft);
    } finally {
      view?.unmount();
      globalThis.fetch = originalFetch;
      Object.assign(chat, previous);
      delete chat.startProjectDraft;
      localStorage.clear();
    }
  });

  test("renders the ready empty state and opens primary controls", async () => {
    const user = userEvent.setup();
    const view = render(<App />);

    expect(screen.getByText("Quick project setup")).toBeInTheDocument();
    // The home delivery example entry point is gone, so the starter grid is the only hint row.
    expect(screen.queryByRole("button", { name: "View delivery examples" })).not.toBeInTheDocument();
    const settings = screen.queryByLabelText("Settings");
    if (settings) await user.click(settings);
    fireEvent.keyDown(document, { key: "k", ctrlKey: true });
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });
    await user.click(screen.getByLabelText("Select project"));
    expect(screen.getByRole("listbox", { name: "Projects" })).toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });
    // With no project the picker is highlighted so newcomers notice it.
    expect(screen.getByLabelText("Select project")).toHaveClass("is-unset");
    expect(screen.queryByText(/Select a project first to inspect/)).not.toBeInTheDocument();
    await user.click(screen.getByText("Check the runtime"));
    expect(screen.getByRole("listbox", { name: "Projects" })).toBeInTheDocument();
    expect(screen.getByRole("textbox").value).toBe("");
    expect(screen.queryByText("Connect test environment")).not.toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });
    const previousProject = chat.projectId;
    try {
      chat.projectId = "p1";
      view.rerender(<App />);
      await user.click(screen.getByText("Check the runtime"));
      expect(screen.getByRole("textbox").value).toMatch(/^Check this project's runner/);
      expect(screen.queryByText(/Add the repository and commands you want to run/)).not.toBeInTheDocument();
      await user.click(screen.getByText("Choose a delivery LOOP"));
      expect(screen.getByRole("textbox").value).toMatch(/built-in product, frontend, and backend delivery workflows/);
      expect(chat.send).not.toHaveBeenCalled();
    } finally {
      chat.projectId = previousProject;
    }
  });

  test("the CodeBuddy model menu displays the current credential source and personal settings action", async () => {
    const saved = { ...chat };
    const user = userEvent.setup();
    Object.assign(chat, { sponsored: true, modelCredentialSource: "Platform shared models" });
    try {
      const view = render(<App />);
      await user.click(screen.getByRole("button", { name: "Select model" }));
      const menu = screen.getByRole("menu", { name: "Model" });
      expect(within(menu).getAllByText("Platform shared models")).toHaveLength(2);
      expect(within(menu).getByRole("menuitem", { name: "Set up a personal CodeBuddy key" })).toBeInTheDocument();
      Object.assign(chat, { user: { ...chat.user, codeBuddyApiKeyConfigured: true }, sponsored: false, modelCredentialSource: "Personal API Key" });
      view.rerender(<App />);
      expect(within(menu).getAllByText("Personal API Key")).toHaveLength(2);
      expect(within(menu).getByRole("menuitem", { name: "Manage your personal CodeBuddy key" })).toBeInTheDocument();
    } finally {
      Object.assign(chat, saved);
    }
  });

  test("upload skips a partial download and keeps the complete file", async () => {
    const previous = { ...chat };
    const originalFetch = globalThis.fetch;
    const upload = vi.fn(async (url, options) => {
      if (String(url).endsWith("/api/assistant/attachments")) {
        const name = options.body.get("file").name;
        return { ok: true, json: async () => ({ id: "complete-file", name, mimeType: "text/plain", size: 9 }) };
      }
      return { ok: true, json: async () => [] };
    });
    globalThis.fetch = upload;
    Object.assign(chat, { activeId: null, session: null, local: false });
    try {
      const { container } = render(<App />);
      fireEvent.change(container.querySelector('input[type="file"]'), {
        target: { files: [
          new File(["partial content"], "meeting.CRDOWNLOAD"),
          new File(["normal content"], "meeting.crdownload.md", { type: "text/markdown" }),
        ] },
      });
      expect(await screen.findByText("meeting.crdownload.md")).toBeInTheDocument();
      const uploads = upload.mock.calls.filter(([url]) => String(url).endsWith("/api/assistant/attachments"));
      expect(uploads).toHaveLength(1);
      expect(uploads[0][1].body.get("file").name).toBe("meeting.crdownload.md");
      expect(chat.setError).toHaveBeenCalledWith(expect.stringContaining("still downloading"));
    } finally {
      globalThis.fetch = originalFetch;
      Object.assign(chat, previous);
    }
  });

  test("a published SOP document can be submitted for a reviewable project LOOP draft", async () => {
    const previous = { ...chat };
    const user = userEvent.setup();
    const file = { id: "24cfc5281ed6b06f61a545a1758aa66c", name: "release-plan.md", mimeType: "text/markdown", size: 120 };
    const session = { id: "sop-conversion", title: "Launch workflow", projectId: "p1", messages: [
      { role: "assistant", content: "Published file", attachments: [file] },
    ] };
    const preference = `orqestra.assistant.conversation.u1.approval.session:${JSON.stringify([session.id, session.projectId])}`;
    localStorage.setItem(preference, JSON.stringify({ mode: "auto" }));
    Object.assign(chat, { session, activeId: session.id, projectId: "p1", local: false, readOnly: false, busy: false });
    try {
      render(<App />);
      await user.click(screen.getByRole("button", { name: "Save as workflow draft release-plan.md" }));
      expect(screen.getByRole("textbox", { name: "Message" }).value).toContain("Keep the steps, human gates and deliverables.");
      expect(screen.getByText(/This message drafts a LOOP for you to review/)).toBeInTheDocument();
      expect(chat.send).not.toHaveBeenCalled();
      await user.click(screen.getByRole("button", { name: "Send message" }));
      expect(chat.send).toHaveBeenCalledWith(expect.objectContaining({
        approvalMode: "confirm", attachments: [], text: expect.stringContaining(file.id),
      }));
      expect(JSON.parse(localStorage.getItem(preference)).mode).toBe("auto");
    } finally {
      localStorage.removeItem(preference);
      localStorage.removeItem(`agentflow.native-chat.draft.u1.${session.id}`);
      Object.assign(chat, previous);
    }
  });

  test("conversation search finds an unloaded conversation by message text", async () => {
    const originalFetch = globalThis.fetch;
    const user = userEvent.setup();
    const query = "Rollout order";
    globalThis.fetch = vi.fn(async url => {
      const path = new URL(url, location.origin);
      const hit = path.pathname === "/api/assistant/sessions" && path.searchParams.get("messageQuery") === query;
      return {
        ok: true,
        json: async () => hit ? [{
          id: "from-history", title: "Delivery discussion", projectId: "p1", updatedAt: "2026-10-21T10:00:00Z",
        }] : [],
      };
    });
    try {
      render(<App />);
      fireEvent.keyDown(document, { key: "k", ctrlKey: true });
      await user.type(screen.getByLabelText("Search titles, projects or messages"), query);
      expect(await within(screen.getByRole("dialog")).findByText("Delivery discussion")).toBeInTheDocument();
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test("the shell can open the existing conversation search from another view", () => {
    render(<App />);
    const openSearch = (origin) => fireEvent(window, new MessageEvent("message", {
      source: window.parent, origin, data: { type: "agentflow-chat-open-search" },
    }));
    openSearch("https://unrelated.test");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    openSearch(location.origin);
    expect(screen.getByRole("dialog", { name: "Search conversations" })).toBeInTheDocument();
  });

  test("ordinary project conversations explain who can read sent files and link access", () => {
    const previous = { ...chat };
    const session = { id: "visibility", title: "Delivery follow-up", projectId: "p1", messages: [] };
    Object.assign(chat, { session, activeId: session.id, projectId: "p1", local: false });
    try {
      const view = render(<App />);
      const badge = screen.getByText("Visible to the project");
      expect(badge).toHaveAttribute("title", expect.stringContaining("sent attachments"));
      expect(badge).toHaveAttribute("title", expect.stringContaining("with this link"));
      chat.session = { ...session, knowledgeRestricted: true };
      view.rerender(<App />);
      expect(screen.getByText("Visible to the project").getAttribute("title")).not.toContain("with this link");
    } finally {
      Object.assign(chat, previous);
    }
  });

  test("questions and replies show when they were sent, and the header switches project", async () => {
    const user = userEvent.setup();
    const previous = { ...chat };
    const today = (h, m) => {
      const d = new Date();
      d.setHours(h, m, 0, 0);
      return d.toISOString();
    };
    Object.assign(chat, {
      sessions: [{ id: "s9", title: "With timestamps", projectId: "p1", updatedAt: today(9, 0), messages: [] }],
      activeId: "s9",
      session: {
        id: "s9",
        title: "With timestamps",
        projectId: "p1",
        model: "m1",
        messages: [
          // Saved before questions were stamped: falls back to the reply start.
          { role: "user", content: "Old question", createdAt: "0001-01-01T00:00:00Z" },
          { role: "assistant", content: "Old answer", startedAt: today(8, 5), createdAt: today(8, 6), activity: [] },
          { role: "user", content: "New question", createdAt: today(9, 1) },
          { role: "assistant", content: "New answer", startedAt: today(9, 1), createdAt: today(9, 2), activity: [] },
        ],
      },
      projectId: "p1",
    });
    const view = render(<App />);
    const times = [...document.querySelectorAll("time.message-time")].map((t) => t.textContent);
    expect(times).toEqual(["08:05", "08:06", "09:01", "09:02"]);
    expect(document.querySelectorAll(".message-author time.message-time")).toHaveLength(2);
    expect(document.querySelectorAll(".message-actions time.message-time")).toHaveLength(2);

    const switcher = screen.getByRole("button", { name: "Project: Sample project, switch project" });
    // jsdom has no layout; give the anchor a box so the menu stays open.
    switcher.getBoundingClientRect = () => ({ top: 10, bottom: 30, left: 600, right: 700, width: 100, height: 20 });
    await user.click(switcher);
    const list = screen.getByRole("listbox", { name: "Switch project" });
    expect(list).toBeInTheDocument();
    fireEvent.click(screen.getByRole("option", { name: /Personal conversation/ }));
    expect(chat.selectProject).toHaveBeenCalledWith("");
    view.unmount();
    Object.assign(chat, previous);
  });

  test("renders a populated conversation and sends text", async () => {
    const user = userEvent.setup();
    const previous = { ...chat };
    Object.assign(chat, {
      sessions: [
        {
          id: "s1",
          title: "Existing chat",
          projectId: "p1",
          userId: "another-creator",
          updatedAt: new Date().toISOString(),
          messages: [],
        },
      ],
      activeId: "s1",
      session: {
        id: "s1",
        title: "Existing chat",
        projectId: "p1",
        userId: "another-creator",
        model: "m1",
        messages: [
          { role: "user", content: "Hello", createdAt: new Date().toISOString() },
          {
            role: "assistant",
            content: "Reply content",
            createdAt: new Date().toISOString(),
            activity: [],
          },
        ],
      },
      projectId: "p1",
    });
    const view = render(<App />);
    expect(screen.getAllByText("Existing chat").length).toBeGreaterThan(0);
    const textbox = screen.getByRole("textbox");
    await user.type(textbox, "for");
    const send = screen.queryByRole("button", { name: "Send message" });
    if (send) await user.click(send);
    expect(chat.send).toHaveBeenCalled();

    await user.click(screen.getByLabelText("Edit message"));
    const edit = screen.getByRole("dialog");
    await user.clear(edit.querySelector("textarea"));
    await user.type(edit.querySelector("textarea"), "Edited message");
    chat.edit.mockResolvedValueOnce({ id: "s1", messages: [] });
    await user.click(screen.getByText("Save and regenerate"));
    expect(chat.edit).toHaveBeenCalled();

    await user.click(screen.getByLabelText("Rename conversation"));
    const renameDialog = screen.getByRole("dialog", { name: "Rename conversation" });
    const rename = within(renameDialog).getByRole("textbox", { name: "Conversation name" });
    await user.clear(rename);
    await user.type(rename, "New chat title");
    let failRename;
    chat.rename.mockReturnValueOnce(new Promise((_, reject) => { failRename = reject; }));
    await user.keyboard("{Enter}");
    expect(within(renameDialog).getByRole("button", { name: "Saving…" })).toBeDisabled();
    expect(chat.rename).toHaveBeenCalledTimes(1);
    await act(async () => failRename(new Error("Could not save the conversation name")));
    expect(within(renameDialog).getByRole("alert")).toHaveTextContent("Could not save the conversation name");
    expect(rename).toHaveValue("New chat title");
    chat.rename.mockResolvedValueOnce(true);
    await user.click(within(renameDialog).getByRole("button", { name: "Save" }));
    expect(renameDialog).not.toBeInTheDocument();

    const showSidebar = screen.queryByLabelText("Show conversation sidebar");
    if (showSidebar) await user.click(showSidebar);
    // Pinning moves the row to another section; query the live row each time.
    const openSessionMenu = async () => {
      const sessionLink = document.querySelector(".session-link");
      expect(sessionLink).toBeInTheDocument();
      fireEvent.contextMenu(sessionLink, { clientX: 20, clientY: 20 });
      return screen.findByRole("menu", { name: "Conversation actions" });
    };
    await user.click(within(await openSessionMenu()).getByRole("menuitem", { name: "Pinned" }));
    await user.click(within(await openSessionMenu()).getByRole("menuitem", { name: "Archive" }));
    expect(chat.archive).toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole("menu", { name: "Conversation actions" })).not.toBeInTheDocument());
    await user.click(within(await openSessionMenu()).getByRole("menuitem", { name: "Delete" }));
    const deleteDialog = await screen.findByRole("dialog", { name: "Delete conversation" });
    await user.click(within(deleteDialog).getByRole("button", { name: "Delete" }));
    expect(chat.remove).toHaveBeenCalled();
    await user.click(await screen.findByLabelText("Filter conversations"));
    await user.click(screen.getByText("Archived"));
    await user.click(screen.getByLabelText("Search conversations"));
    await user.type(screen.getByLabelText("Search titles, projects or messages"), "Existing");
    fireEvent.keyDown(document, { key: "Escape" });
    await user.click(screen.getByLabelText("Search conversations"));
    expect(screen.getByLabelText("Search titles, projects or messages")).toHaveValue("Existing");
    fireEvent.keyDown(document, { key: "Escape" });
    fireEvent.keyDown(document, { key: ",", ctrlKey: true });
    expect(screen.getByText("Personal settings and model credentials")).toBeInTheDocument();
    view.unmount();
    Object.assign(chat, previous);
  });

  test("renders live generation, errors, artifacts, and toolbar menus", async () => {
    const user = userEvent.setup();
    const previous = { ...chat };
    Object.assign(chat, {
      sessions: [
        { id: "s2", title: "Running chat", projectId: "p1", updatedAt: new Date().toISOString(), messages: [] },
      ],
      activeId: "s2",
      session: {
        id: "s2",
        title: "Running chat",
        projectId: "p1",
        model: "m1",
        messages: [
          {
            role: "assistant",
            content: JSON.stringify({
              message: "Generated artifact",
              drafts: [{ tool: "workflows_save", body: { name: "Delivery LOOP", projectId: "p1" } }],
            }),
            attachments: [{ id: "img1", name: "result.png", mimeType: "image/png" }],
            createdAt: new Date().toISOString(),
          },
        ],
      },
      projectId: "p1",
      generation: { id: "g1", status: "running", startedAt: new Date().toISOString(), updatedAt: new Date().toISOString() },
      live: {
        answer: "Streaming reply",
        thinking: "Thinking",
        tools: [],
        activity: [{ id: "live1", kind: "thinking", text: "Analyze", startedAt: new Date().toISOString() }],
      },
      error: "Test error occurred",
      busy: true,
    });
    render(<App />);
    expect(screen.getByText("Streaming reply")).toBeInTheDocument();
    expect(screen.getByText("Test error occurred")).toBeInTheDocument();
    await user.click(screen.getByLabelText("View conversation artifacts"));
    expect(screen.getByLabelText("Conversation artifacts")).toBeInTheDocument();
    const add = screen.queryByLabelText("Add");
    if (add) await user.click(add);
    const project = screen.queryByLabelText("Select project");
    if (project) await user.click(project);
    const stop = screen.queryByLabelText("Stop generating");
    if (stop) await user.click(stop);
    expect(chat.stop).toHaveBeenCalled();
    Object.assign(chat, previous);
  });

  test("the composer switches CLI and keeps the effort picker", async () => {
    const user = userEvent.setup();
    const previous = { ...chat };
    chat.setExecutor = vi.fn();
    chat.executors = [
      ...previous.executors,
      { id: "pi", icon: "terminal", label: "Pi", detail: "Pi" },
      { id: "agy", icon: "sparkles", label: "Antigravity", detail: "Antigravity" },
      { id: "kimi", icon: "terminal", label: "Kimi Code", detail: "Kimi Code" },
    ];
    const view = render(<App />);
    await user.click(screen.getByRole("button", { name: "CLI" }));
    const pi = await screen.findByRole("menuitemradio", { name: "Pi" });
    expect(pi.querySelector('[data-model-provider="pi"] svg')).not.toBeNull();
    const agy = screen.getByRole("menuitemradio", { name: "Antigravity" });
    expect(agy.querySelector('[data-model-provider="antigravity"] svg')).not.toBeNull();
    const kimi = screen.getByRole("menuitemradio", { name: "Kimi Code" });
    expect(kimi.querySelector('[data-model-provider="kimi-code"] img')).not.toBeNull();
    expect(modelProviderFor({ id: "agy:gemini-4-neon-high" })).toBe("gemini");
    expect(modelProviderFor({ id: "agy:claude-opus-5-5-high" })).toBe("claude");
    expect(modelProviderFor({ id: "claude-code:opus" })).toBe("claude");
    expect(modelProviderFor({ id: "cursor:composer-2.5" })).toBe("cursor");
    expect(modelProviderFor({ id: "cursor:cursor-grok-4.6" })).toBe("xai");
    expect(modelProviderFor({ id: "cursor:muse-wonder-1.0" })).toBe("meta");
    expect(modelProviderFor({ id: "auto", engine: "cursor" })).toBe("cursor");
    expect(modelProviderFor({ id: "kimi:k3.1-pro-highspeed" })).toBe("kimi");
    expect(modelProviderFor({ id: "kimi:deepseek-v4-pro" })).toBe("deepseek");
    await user.click(await screen.findByRole("menuitemradio", { name: "Codex" }));
    expect(chat.setExecutor).toHaveBeenCalledWith("codex");
    expect(screen.getByRole("button", { name: "Reasoning effort" })).toBeInTheDocument();
    chat.executor = "codex";
    view.rerender(<App />);
    expect(screen.getByRole("button", { name: "Reasoning effort" })).toBeInTheDocument();
    // A saved reply locks the CLI: the switch leaves the composer and the
    // title shows which CLI this conversation uses.
    Object.assign(chat, {
      session: {
        id: "s1",
        title: "Started",
        executor: "codex",
        messages: [{ id: "a1", role: "assistant", model: "m1", content: "hi" }],
      },
    });
    view.rerender(<App />);
    expect(screen.queryByRole("button", { name: "CLI" })).not.toBeInTheDocument();
    expect(document.querySelector(".conversation-engine")).toHaveTextContent("Codex");
    // The first reply, still running, locks it the same way.
    Object.assign(chat, {
      busy: true,
      executor: "codebuddy",
      session: { id: "s2", title: "Generating", executor: "codebuddy", messages: [] },
    });
    view.rerender(<App />);
    expect(screen.queryByRole("button", { name: "CLI" })).not.toBeInTheDocument();
    expect(document.querySelector(".conversation-engine")).toHaveTextContent("CodeBuddy");
    Object.assign(chat, previous);
  });

  test("offers executor setup before the first chat, along with local upload and read-only states", async () => {
    const previous = { ...chat };
    Object.assign(chat, {
      user: { id: "u1", loginName: "tester" },
      executor: "",
      executors: [],
      machinesReady: true,
      activeId: null,
      session: null,
      sessions: [],
      projectId: "",
      sponsoredModel: "",
      local: false,
      busy: false,
      generation: null,
      live: { answer: "", thinking: "", tools: [], activity: [] },
      error: "",
    });
    const view = render(<App />);
    expect(screen.getByRole("button", { name: "Add executor" })).toBeInTheDocument();
    expect(screen.queryByText(/CodeBuddy API Key/)).toBeNull();
    expect(screen.getByRole("button", { name: "Select model" })).toBeDisabled();
    chat.executor = "codex";
    chat.executors = previous.executors.filter(item => item.id === "codex");
    view.rerender(<App />);
    expect(screen.queryByRole("button", { name: "Add executor" })).toBeNull();
    expect(screen.getByRole("button", { name: "CLI" })).toHaveTextContent("Codex");
    chat.executor = "codebuddy";
    chat.local = true;
    view.rerender(<App />);
    const fileInput = document.querySelector('input[type="file"]');
    fireEvent.change(fileInput, {
      target: { files: [new File(["hello"], "hello.txt", { type: "text/plain" })] },
    });
    expect(await screen.findByText("hello.txt")).toBeInTheDocument();
    const originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ id: "remote-file", name: "remote.txt", mimeType: "text/plain", size: 6 }),
    }));
    chat.local = false;
    view.rerender(<App />);
    fireEvent.change(document.querySelector('input[type="file"]'), {
      target: { files: [new File(["remote"], "remote.txt", { type: "text/plain" })] },
    });
    expect(await screen.findByText("remote.txt")).toBeInTheDocument();
    globalThis.fetch = originalFetch;

    Object.assign(chat, {
      local: false,
      activeId: "readonly",
      session: {
        id: "readonly", title: "Shared chat", projectId: "p2", readOnly: true,
        messages: [{ role: "assistant", content: "Read-only content", createdAt: new Date().toISOString() }],
      },
      projectId: "p2",
      readOnly: true,
    });
    view.rerender(<App />);
    expect(document.querySelector(".readonly-notice")?.textContent).toContain("read-only");
    expect(screen.queryByLabelText("Rename conversation")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Shared chat" })).toBeDisabled();

    Object.assign(chat, {
      session: { ...chat.session, readOnly: false, shared: true },
      readOnly: false,
      generation: { id: "g2", status: "failed", error: "Failure reason" },
      live: {
        answer: "Partial content",
        thinking: "",
        tools: [],
        activity: [{ id: "a", kind: "command", detail: "test", startedAt: new Date().toISOString() }],
      },
    });
    view.rerender(<App />);
    expect(screen.getByText("Failure reason")).toBeInTheDocument();
    expect(screen.queryByLabelText("Rename conversation")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Shared chat" })).toBeDisabled();
    Object.assign(chat, previous);
  });

  test("keeps a pasted screenshot visible through sending and transcript refresh", async () => {
    const previous = { ...chat };
    const originalFetch = globalThis.fetch;
    const originalCreate = URL.createObjectURL;
    const originalRevoke = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn(() => "blob:composer-preview");
    URL.revokeObjectURL = vi.fn();
    const attachment = { id: "shot-1", name: "shot.png", mimeType: "image/png", size: 2048 };
    globalThis.fetch = vi.fn(async () => ({
      ok: true, status: 200, json: async () => attachment,
    }));
    const session = { id: "sent-screenshot", projectId: "p1", messages: [] };
    Object.assign(chat, { local: false, activeId: session.id, session, projectId: "p1", readOnly: false });
    const view = render(<App />);
    let acknowledge;
    try {
      fireEvent.paste(screen.getByLabelText("Message"), {
        clipboardData: {
          items: [{ kind: "file", getAsFile: () => new File(["png"], "shot.png", { type: "image/png" }) }],
        },
      });
      const composerImage = await screen.findByLabelText("View image shot.png");
      expect(within(composerImage).getByAltText("shot.png")).toHaveAttribute("src", "blob:composer-preview");
      fireEvent.click(composerImage);
      const lightbox = screen.getByLabelText("View full image shot.png");
      fireEvent.click(within(lightbox).getByRole("button", { name: "Close enlarged image" }));

      chat.send.mockImplementationOnce(({ attachments }) => {
        expect(attachments).toEqual([attachment]);
        chat.session = { ...session, messages: [{ role: "user", content: "Screenshot", attachments }] };
        return new Promise((resolve) => { acknowledge = resolve; });
      });
      fireEvent.click(screen.getByRole("button", { name: "Send message" }));
      view.rerender(<App />);
      const messageImage = () => view.container.querySelector(".message-attachments img");
      expect(messageImage()).toHaveAttribute("src", "blob:composer-preview");
      await act(async () => acknowledge(true));
      expect(screen.queryByLabelText("View image shot.png")).toBeNull();
      chat.session = JSON.parse(JSON.stringify(chat.session));
      view.rerender(<App />);
      expect(messageImage()).toHaveAttribute("src", "blob:composer-preview");
      expect(URL.revokeObjectURL).not.toHaveBeenCalledWith("blob:composer-preview");
    } finally {
      view.unmount();
      Object.assign(chat, previous);
      globalThis.fetch = originalFetch;
      try {
        expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:composer-preview");
      } finally {
        if (originalCreate) URL.createObjectURL = originalCreate;
        else delete URL.createObjectURL;
        if (originalRevoke) URL.revokeObjectURL = originalRevoke;
        else delete URL.revokeObjectURL;
      }
    }
  });

  test("uploads a pasted screenshot over plain HTTP, where crypto.randomUUID is missing", async () => {
    const originalFetch = globalThis.fetch;
    const originalCreate = globalThis.URL.createObjectURL;
    const originalRevoke = globalThis.URL.revokeObjectURL;
    Object.defineProperty(globalThis.crypto, "randomUUID", {
      configurable: true,
      value: undefined,
    });
    globalThis.URL.createObjectURL = vi.fn(() => "blob:http-preview");
    globalThis.URL.revokeObjectURL = vi.fn();
    globalThis.fetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ id: "shot-2", name: "http.png", mimeType: "image/png", size: 10 }),
    }));
    Object.assign(chat, {
      local: false,
      activeId: null,
      session: null,
      projectId: "p1",
      readOnly: false,
    });
    try {
      const view = render(<App />);
      fireEvent.paste(screen.getByLabelText("Message"), {
        clipboardData: {
          items: [
            {
              kind: "file",
              getAsFile: () => new File(["png"], "http.png", { type: "image/png" }),
            },
          ],
        },
      });
      await screen.findByLabelText("View image http.png");
      expect(chat.setError).not.toHaveBeenCalledWith(
        expect.stringContaining("randomUUID"),
      );
      view.unmount();
    } finally {
      delete globalThis.crypto.randomUUID;
      globalThis.fetch = originalFetch;
      if (originalCreate) globalThis.URL.createObjectURL = originalCreate;
      else delete globalThis.URL.createObjectURL;
      if (originalRevoke) globalThis.URL.revokeObjectURL = originalRevoke;
      else delete globalThis.URL.revokeObjectURL;
    }
  });

  const artifactSessions = (messages) => ({
    id: "session-artifacts",
    title: "Artifact chat",
    projectId: "p1",
    messages,
  });

  test("reveals the artifact drawer when a reply generates an artifact", async () => {
    const previous = { ...chat };
    Object.assign(chat, {
      local: false,
      projectId: "p1",
      activeId: "session-artifacts",
      readOnly: false,
      sessions: [],
      busy: false,
      generation: null,
      live: { answer: "", thinking: "", tools: [], activity: [] },
      session: artifactSessions([
        { id: "msg-1", role: "assistant", content: "Check current status first" },
      ]),
    });
    const view = render(<App />);
    expect(document.getElementById("conversation-artifacts")).toBeNull();

    Object.assign(chat, {
      session: artifactSessions([
        { id: "msg-1", role: "assistant", content: "Check current status first" },
        {
          id: "msg-2",
          role: "assistant",
          content: "Script generated",
          attachments: [
            { id: "att-1", name: "code-1.bash", mimeType: "text/x-shellscript", size: 32 },
          ],
        },
      ]),
    });
    view.rerender(<App />);
    await waitFor(() =>
      expect(document.getElementById("conversation-artifacts")).toBeTruthy(),
    );
    expect(
      document.getElementById("conversation-artifacts").getAttribute("aria-hidden"),
    ).toBeNull();
    view.unmount();
    Object.assign(chat, previous);
  });

  test("keeps the artifact drawer closed for a restored conversation without new artifacts", async () => {
    const previous = { ...chat };
    Object.assign(chat, {
      local: false,
      projectId: "p1",
      activeId: "session-artifacts",
      readOnly: false,
      sessions: [],
      busy: false,
      generation: null,
      live: { answer: "", thinking: "", tools: [], activity: [] },
      session: artifactSessions([
        {
          id: "msg-1",
          role: "assistant",
          content: "Previously generated script",
          attachments: [
            { id: "att-1", name: "code-1.bash", mimeType: "text/x-shellscript", size: 32 },
          ],
        },
      ]),
    });
    const view = render(<App />);
    expect(screen.getByLabelText("View conversation artifacts")).toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, 320));
    expect(document.getElementById("conversation-artifacts")).toBeNull();
    view.unmount();
    Object.assign(chat, previous);
  });

  // 46 turns with pending drafts in MSG-039 and MSG-045; the recent view holds
  // the last 40 (offset 6) until the full transcript arrives.
  const longDraftSession = () => {
    const messages = Array.from({ length: 46 }, (_, index) => {
      const label = `MSG-${String(index).padStart(3, "0")}`;
      if (index !== 39 && index !== 45)
        return { id: label, role: index % 2 ? "assistant" : "user", content: label };
      const title = `DRAFT-${String(index).padStart(3, "0")}`;
      return {
        id: label,
        role: "assistant",
        content: JSON.stringify({
          message: `${label} draft`,
          drafts: [{ tool: "issues_save", body: { projectId: "p1", title } }],
        }),
      };
    });
    const full = { id: "long-draft", title: "Long conversation", projectId: "p1", messages };
    const tail = { ...full, messagesPartial: true, messagesOffset: 6, messages: messages.slice(6) };
    return { full, tail };
  };
  const openLongDraft = (session) => Object.assign(chat, {
    local: false,
    projectId: "p1",
    activeId: "long-draft",
    readOnly: false,
    sessions: [],
    busy: false,
    generation: null,
    live: { answer: "", thinking: "", tools: [], activity: [] },
    session,
  });

  test("keeps the drawer closed when the full transcript replaces the recent tail", async () => {
    const previous = { ...chat };
    const { full, tail } = longDraftSession();
    openLongDraft(tail);
    const view = render(<App />);
    await new Promise((resolve) => setTimeout(resolve, 320));
    expect(document.getElementById("conversation-artifacts")).toBeNull();
    // The earlier turns arrive; their artifacts are restored, not generated.
    openLongDraft(full);
    view.rerender(<App />);
    await new Promise((resolve) => setTimeout(resolve, 320));
    expect(document.getElementById("conversation-artifacts")).toBeNull();
    expect(document.getElementById("artifact-unread-description")).toBeNull();
    view.unmount();
    Object.assign(chat, previous);
  });

  test("a draft selected on the recent tail stays selected when the full transcript arrives", async () => {
    const previous = { ...chat };
    const { full, tail } = longDraftSession();
    openLongDraft(tail);
    const applyDraft = vi.fn(async () => {});
    chat.applyDraft = applyDraft;
    const view = render(<App />);
    await userEvent.click(screen.getByLabelText("View conversation artifacts"));
    const drawer = await waitFor(() => {
      const panel = document.getElementById("conversation-artifacts");
      expect(panel).toBeTruthy();
      return panel;
    });
    await userEvent.click(within(drawer).getByText("DRAFT-045"));
    await waitFor(() => expect(within(drawer).getAllByText(/DRAFT-045/).length).toBeGreaterThan(0));
    // Each transcript turn still shows its own draft card.
    const cards = [...document.querySelectorAll(".message-drafts .draft-card")].map((card) => card.textContent);
    expect(cards).toHaveLength(2);
    expect(cards[0]).toContain("DRAFT-039");
    expect(cards[1]).toContain("DRAFT-045");

    openLongDraft(full);
    view.rerender(<App />);
    const panel = document.getElementById("conversation-artifacts");
    expect(within(panel).queryByText(/DRAFT-039/)).toBeNull();
    const confirm = within(panel)
      .getAllByRole("button")
      .find((button) => button.className.includes("primary-button") && /^Save requirement$/.test(button.textContent));
    expect(confirm).toBeTruthy();
    await userEvent.click(confirm);
    await waitFor(() => expect(applyDraft).toHaveBeenCalled());
    expect(applyDraft.mock.calls[0].slice(0, 2)).toEqual([45, 0]);
    expect(applyDraft.mock.calls[0][2].expected.body.title).toBe("DRAFT-045");
    view.unmount();
    Object.assign(chat, previous);
  });

  test("keeps the artifact drawer closed when the user attaches a file", async () => {
    const previous = { ...chat };
    Object.assign(chat, {
      local: false,
      projectId: "p1",
      activeId: "session-artifacts",
      readOnly: false,
      sessions: [],
      busy: false,
      generation: null,
      live: { answer: "", thinking: "", tools: [], activity: [] },
      session: artifactSessions([
        { id: "msg-1", role: "user", content: "Check this file" },
      ]),
    });
    const view = render(<App />);

    Object.assign(chat, {
      session: artifactSessions([
        {
          id: "msg-1",
          role: "user",
          content: "Check this file",
          attachments: [
            { id: "att-upload", name: "screenshot.png", mimeType: "image/png", size: 64 },
          ],
        },
      ]),
    });
    view.rerender(<App />);
    await new Promise((resolve) => setTimeout(resolve, 320));
    expect(document.getElementById("conversation-artifacts")).toBeNull();
    view.unmount();
    Object.assign(chat, previous);
  });
});

describe("sidebar conversation filter", () => {
  test("only lists conversations the reader took part in", async () => {
    const user = userEvent.setup();
    const previous = { ...chat };
    const now = new Date().toISOString();
    Object.assign(chat, {
      activeId: null,
      session: null,
      projectId: "p1",
      sessions: [
        {
          id: "mine",
          title: "Project chat I joined",
          projectId: "p1",
          shared: true,
          participants: [
            { id: "u1", name: "tester" },
            { id: "u2", name: "Colleague" },
          ],
          updatedAt: now,
          messages: [],
        },
        {
          id: "theirs",
          title: "Chat started by a colleague alone",
          projectId: "p1",
          shared: true,
          participants: [{ id: "u2", name: "Colleague" }],
          updatedAt: now,
          messages: [],
        },
      ],
    });
    const view = render(<App />);
    try {
      const showSidebar = screen.queryByLabelText("Show conversation sidebar");
      if (showSidebar) await user.click(showSidebar);
      expect(screen.getAllByText("Chat started by a colleague alone").length).toBeGreaterThan(0);

      await user.click(screen.getByLabelText("Filter conversations"));
      await user.click(screen.getByText("Only conversations I joined"));

      expect(screen.queryByText("Chat started by a colleague alone")).not.toBeInTheDocument();
      expect(screen.getAllByText("Project chat I joined").length).toBeGreaterThan(0);

      await user.click(screen.getByLabelText("Filter conversations"));
      expect(
        screen.getByText("Only conversations I joined").closest("[role=menuitemradio]"),
      ).toHaveAttribute("aria-checked", "true");
      await user.click(screen.getByText("Recent conversations"));
      expect(screen.getAllByText("Chat started by a colleague alone").length).toBeGreaterThan(0);
    } finally {
      view.unmount();
      Object.assign(chat, previous);
    }
  });
});

describe("sidebar reply status", () => {
  test("an unread completed reply shows a blue dot, a running one spins, a failed one warns", async () => {
    const user = userEvent.setup();
    const previous = { ...chat };
    const originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ ok: true, recorded: true }) }));
    const now = new Date().toISOString();
    const row = (id, title, generationStatus, generationId, unread = false) => ({
      id, title, projectId: "p1", userId: "u1", generationStatus, generationId, unread, updatedAt: now, messages: [],
    });
    Object.assign(chat, {
      activeId: null,
      session: null,
      projectId: "p1",
      sessions: [
        row("unread", "Done unread", "completed", "g2", true),
        row("read", "Done read", "completed", "g3"),
        row("busy", "Generating", "running", "g4"),
        row("broken", "Generation failed", "failed", "g5"),
      ],
    });
    const view = render(<App />);
    try {
      const showSidebar = screen.queryByLabelText("Show conversation sidebar");
      if (showSidebar) await user.click(showSidebar);
      const status = (title) =>
        screen.getAllByText(title)[0].closest(".session-link").querySelector(".session-status");
      await waitFor(() => expect(status("Done unread")).toHaveAttribute("data-session-status", "unread"));
      expect(status("Done unread")).toHaveAccessibleName("Unread reply");
      expect(status("Done unread").querySelector(".session-unread-dot")).not.toBeNull();
      expect(status("Done read")).toBeNull();
      expect(status("Generating").querySelector('[data-icon="arc-spinner"]')).not.toBeNull();
      expect(status("Generation failed").querySelector('[data-icon="alert"]')).not.toBeNull();

      // Opening the conversation reports the reply read and clears its dot.
      Object.assign(chat, { activeId: "unread" });
      view.rerender(<App />);
      await waitFor(() =>
        expect(globalThis.fetch).toHaveBeenCalledWith(
          "/api/assistant/sessions/unread/read",
          expect.objectContaining({ method: "POST", body: JSON.stringify({ generationId: "g2" }) }),
        ),
      );
      Object.assign(chat, { activeId: null });
      view.rerender(<App />);
      await waitFor(() => expect(status("Done unread")).toBeNull());
    } finally {
      view.unmount();
      globalThis.fetch = originalFetch;
      Object.assign(chat, previous);
    }
  });
});
