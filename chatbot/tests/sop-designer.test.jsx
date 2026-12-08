import React from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const { read, send } = vi.hoisted(() => ({ read: vi.fn(), send: vi.fn() }));
vi.mock("../src/api.js", async (original) => ({
  ...(await original()),
  api: read,
  write: send,
}));
import SopDesigner from "../src/SopDesigner.jsx";
import {
  BEGIN, BEGUN, CONFIGURE_ROLE, CONTEXT, DRAFT, END, NEW_CONVERSATION, PLACE, READY, REPLY, RESET,
  beginOnCanvas, designerParams, draftSummary, isDesignerSurface, latestSession, postToCanvas, replyDraft, scenarioPage,
} from "../src/sop-designer.js";

const draftReply = (body, warnings = []) => ({
  role: "assistant",
  model: "cb-model",
  content: JSON.stringify({ message: "Added review", drafts: [{ tool: "workflows_save", body, warnings }] }),
});

describe("sop-designer helpers", () => {
  test("parse the surface URL", () => {
    expect(designerParams("?surface=sop-designer&projectId=p&workflowId=w")).toEqual({ surface: "sop-designer", projectId: "p", workflowId: "w" });
    expect(isDesignerSurface("?surface=sop-designer")).toBe(true);
    expect(isDesignerSurface("?projectId=p")).toBe(false);
  });

  test("pick the newest conversation of the LOOP", () => {
    const rows = [
      { id: "old", projectId: "p1", workflowId: "w", updatedAt: "2026-11-01T00:00:00Z" },
      { id: "other-project", projectId: "p2", workflowId: "w", updatedAt: "2026-11-09T00:00:00Z" },
      { id: "other", projectId: "p1", workflowId: "x", updatedAt: "2026-11-09T00:00:00Z" },
      { id: "new", projectId: "p1", workflowId: "w", updatedAt: "2026-11-05T00:00:00Z" },
    ];
    expect(latestSession(rows, "p1", "w").id).toBe("new");
    expect(latestSession([], "p1", "w")).toBe(null);
  });

  test("read the workflows_save draft of a reply", () => {
    const body = { name: "Delivery", nodes: [{ id: "a" }, { id: "b" }], edges: [{ source: "a", target: "b" }] };
    expect(replyDraft(draftReply(body, ["Node a has no bound role"]))).toEqual({ tool: "workflows_save", body, warnings: ["Node a has no bound role"] });
    expect(replyDraft({ content: JSON.stringify({ message: "x", drafts: [{ tool: "workflows_save", body: JSON.stringify(body) }] }) }).body).toEqual(body);
    expect(replyDraft({ content: JSON.stringify({ message: "x", drafts: [{ tool: "issues_save", body }] }) })).toBe(null);
    expect(replyDraft({ content: "Plain text reply" })).toBe(null);
    expect(draftSummary({ body })).toBe("Delivery · 2 steps · 1 edge");
  });

  test("page through the scenarios", () => {
    expect(scenarioPage(0)).toHaveLength(4);
    expect(scenarioPage(2)).toEqual(scenarioPage(0));
  });

  test("begin a turn with the canvas, or without one when opened alone", async () => {
    expect(await beginOnCanvas(window, window)).toEqual({ ok: true, canvas: null });
    const frame = document.createElement("iframe");
    document.body.append(frame);
    const canvas = frame.contentWindow;
    canvas.postMessage = vi.fn((message) => {
      window.dispatchEvent(new MessageEvent("message", { source: canvas, origin: location.origin, data: { type: BEGUN, requestId: "stale", ok: false } }));
      window.dispatchEvent(new MessageEvent("message", { source: window, origin: location.origin, data: { type: BEGUN, requestId: message.requestId, ok: false } }));
      window.dispatchEvent(new MessageEvent("message", { source: canvas, origin: location.origin, data: { type: BEGUN, requestId: message.requestId, ok: true, canvas: { id: "w" } } }));
    });
    const begun = await beginOnCanvas(canvas, window);
    expect(canvas.postMessage.mock.calls[0][0].type).toBe(BEGIN);
    expect(begun).toMatchObject({ ok: true, canvas: { id: "w" } });
    vi.useFakeTimers();
    canvas.postMessage = vi.fn();
    const silent = beginOnCanvas(canvas, window, 50);
    vi.advanceTimersByTime(60);
    expect((await silent).ok).toBe(false);
    vi.useRealTimers();
    postToCanvas(RESET, { a: 1 }, canvas, window);
    expect(canvas.postMessage).toHaveBeenLastCalledWith({ type: RESET, a: 1 }, location.origin);
    frame.remove();
  });
});

describe("SopDesigner", () => {
  let frame, canvas, posted, generation, stored;
  const reply = (data) =>
    act(() => {
      window.dispatchEvent(new MessageEvent("message", { source: canvas, origin: location.origin, data }));
    });

  beforeEach(() => {
    localStorage.clear();
    frame = document.createElement("iframe");
    document.body.append(frame);
    canvas = frame.contentWindow;
    posted = [];
    canvas.postMessage = vi.fn((message) => {
      posted.push(message);
      if (message.type === BEGIN) {
        queueMicrotask(() => reply({ type: BEGUN, requestId: message.requestId, ok: true, projectId: "p1", workflowId: "sop-a", canvas: { id: "sop-a", nodes: [{ id: "plan" }], edges: [] } }));
      }
    });
    generation = null;
    stored = null;
    read.mockReset();
    send.mockReset();
    read.mockImplementation(async (path) => {
      if (path.startsWith("/api/assistant/models?surface=sop-designer&projectId=")) return { default: "cb-model", models: [{ id: "cb-model", name: "CB model" }, { id: "codex:gpt", name: "GPT", engine: "codex" }], engines: [{ id: "codebuddy", name: "CodeBuddy", configured: true }, { id: "codex", name: "Codex", configured: true }] };
      if (path.startsWith("/api/assistant/sessions?")) return stored ? [{ id: stored.id, projectId: stored.projectId, workflowId: stored.workflowId, updatedAt: "2026-11-17T08:00:00Z" }] : [];
      if (path.includes("/generation")) {
        if (!generation) throw Object.assign(new Error("not found"), { status: 404 });
        return generation;
      }
      if (path.startsWith("/api/assistant/sessions/")) return stored;
      throw new Error("unexpected " + path);
    });
  });

  afterEach(() => {
    frame.remove();
    vi.useRealTimers();
  });

  test("offers the project Runner account model and explains disabled CLIs", async () => {
    const common = read.getMockImplementation();
    const target = { pool: "runner", runnerId: "local" };
    read.mockImplementation((path) => path.startsWith("/api/assistant/models?") ? Promise.resolve({
      models: [{ id: "codex:local-model", name: "Runner model", engine: "codex" }],
      engines: [
        { id: "codebuddy", name: "CodeBuddy", configured: false, unavailableReason: "API Key required" },
        { id: "codex", name: "Codex", configured: true, executionTarget: target, executionMachine: "Laptop" },
      ],
    }) : common(path));
    send.mockImplementation(async (_path, body) => {
      stored = { id: body.sessionId, workflowId: "sop-a", messages: body.messages };
      return { id: "local-generation", status: "running" };
    });
    render(<SopDesigner search="?surface=sop-designer&projectId=p1&workflowId=sop-a" canvas={canvas} />);
    await screen.findByText(/Laptop · Local account/);
    fireEvent.click(screen.getByLabelText("CLI"));
    expect((await screen.findByRole("menuitemradio", { name: "CodeBuddy" })).getAttribute("aria-disabled")).toBe("true");
    expect(screen.getByText("API Key required")).toBeTruthy();
    expect(screen.getByRole("menuitemradio", { name: "Codex" }).getAttribute("aria-checked")).toBe("true");
    fireEvent.change(screen.getByLabelText("Describe the workflow to draft"), { target: { value: "Generate an acceptance step" } });
    fireEvent.click(screen.getByLabelText("Send orchestration request"));
    await waitFor(() => expect(send).toHaveBeenCalled());
    expect(send.mock.calls[0][1]).toMatchObject({ model: "codex:local-model", executionTarget: target, approvalMode: "confirm" });
  });

  test("a turn asks the canvas for its graph, streams the draft to it and hands over the reply", async () => {
    send.mockImplementation(async (path, body) => {
      expect(path).toBe("/api/assistant/generations");
      stored = { id: body.sessionId, workflowId: "sop-a", messages: [body.messages[0]] };
      generation = {
        id: "g1", status: "running", startedAt: "2026-11-17T08:00:00Z",
        events: [
          { sequence: 1, data: { kind: "draftStart" } },
          { sequence: 2, data: { kind: "draftDelta", detail: '{"message":"Add review","drafts":[{"tool":"workflows_save","body":{"operations":[' } },
        ],
      };
      return generation;
    });
    render(<SopDesigner search="?surface=sop-designer&projectId=p1&workflowId=sop-a" canvas={canvas} />);
    expect(posted[0].type).toBe(READY);
    await screen.findByText("Requirement delivery · clarify to release");
    fireEvent.click(screen.getByText("Requirement delivery · clarify to release"));
    expect(screen.getByLabelText("Describe the workflow to draft").value).toMatch(/clarification/);
    fireEvent.change(screen.getByLabelText("Describe the workflow to draft"), { target: { value: "Add a human review after implementation" } });
    fireEvent.click(screen.getByLabelText("Send orchestration request"));

    await waitFor(() => expect(send).toHaveBeenCalled());
    const request = send.mock.calls[0][1];
    expect(request).toMatchObject({
      surface: "sop-designer", projectId: "p1", workflowId: "sop-a", approvalMode: "confirm", model: "cb-model",
      canvas: { id: "sop-a", nodes: [{ id: "plan" }], edges: [] },
    });
    expect(request.messages).toEqual([expect.objectContaining({ role: "user", content: "Add a human review after implementation" })]);
    expect(await screen.findByText("Add a human review after implementation")).toBeTruthy();
    await waitFor(() => expect(posted.some((m) => m.type === DRAFT && m.buffer.includes("operations"))).toBe(true));
    expect(screen.getByLabelText("Stop generating")).toBeTruthy();

    const body = { id: "sop-a", name: "Delivery", nodes: [{ id: "plan" }, { id: "review" }], edges: [{ source: "plan", target: "review" }] };
    stored = { ...stored, messages: [...stored.messages, draftReply(body, ["Node review has no bound role"])] };
    generation = { ...generation, status: "completed", events: [] };
    await waitFor(() => expect(posted.some((m) => m.type === REPLY)).toBe(true), { timeout: 3000 });
    const handed = posted.find((m) => m.type === REPLY);
    expect(handed).toMatchObject({ generationId: "g1", message: "Added review", draft: { body, warnings: ["Node review has no bound role"] } });
    expect(await screen.findByText("Delivery · 2 steps · 1 edge")).toBeTruthy();
    expect(screen.getByText("Node review has no bound role")).toBeTruthy();
    fireEvent.click(screen.getByText("Place on the canvas again"));
    expect(posted.at(-1)).toEqual({ type: PLACE, draft: body });
  });

  test("reopening the panel shows the conversation without replaying its draft", async () => {
    const body = { id: "sop-a", name: "Delivery", nodes: [], edges: [] };
    stored = { id: "chat-old", projectId: "p1", workflowId: "sop-a", messages: [{ role: "user", content: "Build a workflow" }, draftReply(body)] };
    generation = { id: "g-old", status: "completed", events: [] };
    render(<SopDesigner search="?surface=sop-designer&projectId=p1&workflowId=sop-a" canvas={canvas} />);
    expect(await screen.findByText("Build a workflow")).toBeTruthy();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(posted.some((m) => m.type === REPLY)).toBe(false);
    expect(read).toHaveBeenCalledWith("/api/assistant/sessions?surface=sop-designer&workflowId=sop-a&projectId=p1");

    reply({ type: CONTEXT, projectId: "p2", workflowId: "sop-a" });
    await waitFor(() => expect(read).toHaveBeenCalledWith("/api/assistant/sessions?surface=sop-designer&workflowId=sop-a&projectId=p2"));
    expect(screen.queryByText("Build a workflow")).toBeNull();
    reply({ type: NEW_CONVERSATION });
    expect(await screen.findByText("Requirement delivery · clarify to release")).toBeTruthy();
    expect(posted.at(-1).type).toBe(RESET);

    stored = null;
    reply({ type: CONTEXT, projectId: "p1", workflowId: "sop-b" });
    await waitFor(() => expect(read).toHaveBeenCalledWith("/api/assistant/sessions?surface=sop-designer&workflowId=sop-b&projectId=p1"));
  });

  test("opens the role configuration from a saved assistant draft", async () => {
    const role = { id: "reviewer", name: "Change reviewer", description: "Inspect this change", prompt: "Summarize the review findings" };
    stored = {
      id: "chat-role", projectId: "p1", workflowId: "sop-a",
      messages: [{ role: "assistant", content: JSON.stringify({
        message: "Prepared role draft", drafts: [{ tool: "agents_save", body: role }],
      }) }],
    };
    generation = { id: "g-role", status: "completed", events: [] };
    render(<SopDesigner search="?surface=sop-designer&projectId=p1&workflowId=sop-a" canvas={canvas} />);
    fireEvent.click(await screen.findByRole("button", { name: "Configure and create the role" }));
    expect(posted.at(-1)).toEqual({ type: CONFIGURE_ROLE, projectId: "p1", workflowId: "sop-a", role });
    expect(send).not.toHaveBeenCalled();
  });

  test("a deleted conversation starts fresh and can accept another turn", async () => {
    stored = { id: "chat-deleted", projectId: "p1", workflowId: "sop-a", messages: [{ role: "user", content: "Previous turn" }] };
    send.mockImplementation(async (_path, body) => {
      const messages = [...(stored?.messages || []), ...body.messages, { role: "assistant", content: "Received" }];
      stored = { id: body.sessionId, projectId: "p1", workflowId: "sop-a", messages };
      generation = { id: "g-" + send.mock.calls.length, status: "completed", events: [] };
      return generation;
    });
    render(<SopDesigner search="?surface=sop-designer&projectId=p1&workflowId=sop-a" canvas={canvas} />);
    await screen.findByText("Previous turn");
    const readSession = read.getMockImplementation();
    read.mockImplementation((path) => {
      if (path === "/api/assistant/sessions/chat-deleted") {
        return Promise.reject(Object.assign(new Error("Conversation not found"), { status: 404 }));
      }
      return readSession(path);
    });
    stored = null;

    fireEvent.change(screen.getByLabelText("Describe the workflow to draft"), { target: { value: "First turn after recovery" } });
    fireEvent.click(screen.getByLabelText("Send orchestration request"));
    await screen.findByText("Received");
    const newSession = send.mock.calls[0][1].sessionId;
    expect(newSession).not.toBe("chat-deleted");
    expect(posted.some((m) => m.type === RESET)).toBe(true);
    expect(screen.queryByText("Previous turn")).toBeNull();

    fireEvent.change(screen.getByLabelText("Describe the workflow to draft"), { target: { value: "Second turn after recovery" } });
    fireEvent.click(screen.getByLabelText("Send orchestration request"));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    expect(send.mock.calls[1][1].sessionId).toBe(newSession);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  test("a delayed generation response stays with the project that sent it", async () => {
    let finish;
    send.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    render(<SopDesigner search="?surface=sop-designer&projectId=p1&workflowId=sop-a" canvas={canvas} />);
    fireEvent.change(await screen.findByLabelText("Describe the workflow to draft"), { target: { value: "Message only for project 1" } });
    fireEvent.click(screen.getByLabelText("Send orchestration request"));
    await waitFor(() => expect(send).toHaveBeenCalled());
    reply({ type: CONTEXT, projectId: "p2", workflowId: "sop-a" });
    await waitFor(() => expect(read).toHaveBeenCalledWith("/api/assistant/sessions?surface=sop-designer&workflowId=sop-a&projectId=p2"));
    const oldId = send.mock.calls[0][1].sessionId;
    await act(async () => finish({ id: "previous-generation", sessionId: oldId, status: "running" }));
    expect(read.mock.calls.some(([url]) => url.includes("/sessions/" + oldId))).toBe(false);
  });

  test("a refused or failed turn is reported and the canvas is told to restore", async () => {
    canvas.postMessage = vi.fn((message) => {
      posted.push(message);
      if (message.type === BEGIN) queueMicrotask(() => reply({ type: BEGUN, requestId: message.requestId, ok: false, error: "The canvas is still generating the previous flow; please wait" }));
    });
    render(<SopDesigner search="?surface=sop-designer&projectId=p1&workflowId=sop-a" canvas={canvas} />);
    fireEvent.change(await screen.findByLabelText("Describe the workflow to draft"), { target: { value: "Make a change" } });
    fireEvent.click(screen.getByLabelText("Send orchestration request"));
    expect(await screen.findByRole("alert")).toHaveProperty("textContent", "The canvas is still generating the previous flow; please wait");
    expect(send).not.toHaveBeenCalled();
    expect(posted.at(-1)).toEqual({ type: END, error: "The canvas is still generating the previous flow; please wait" });
  });

  test("without a project the turn does not start", async () => {
    render(<SopDesigner search="?surface=sop-designer&workflowId=sop-a" canvas={canvas} />);
    fireEvent.change(await screen.findByLabelText("Describe the workflow to draft"), { target: { value: "Build one" } });
    expect(screen.getByLabelText("Send orchestration request").disabled).toBe(true);
    expect(screen.getByText("Select a project in the top bar first")).toBeTruthy();
    expect(posted.some((m) => m.type === BEGIN)).toBe(false);
  });

  test("another CLI starts a new conversation and keeps the choice", async () => {
    const body = { id: "sop-a", name: "Delivery", nodes: [], edges: [] };
    stored = { id: "chat-old", projectId: "p1", workflowId: "sop-a", messages: [{ role: "user", content: "Build a workflow" }, draftReply(body)] };
    send.mockImplementation(async (path, request) => ({ id: "g2", status: "running", events: [], sessionId: request.sessionId }));
    render(<SopDesigner search="?surface=sop-designer&projectId=p1&workflowId=sop-a" canvas={canvas} />);
    await screen.findByText("Build a workflow");
    expect(localStorage.getItem("agentflow.orchestratorModel")).toBe(null);
    // Pick Codex from the CLI picker.
    fireEvent.click(await screen.findByRole("button", { name: "CLI" }));
    fireEvent.click(await screen.findByRole("menuitemradio", { name: "Codex" }));
    await waitFor(() => expect(localStorage.getItem("agentflow.orchestratorModel")).toBe("codex:gpt"));
    expect(localStorage.getItem("agentflow.orchestratorModel.codex")).toBe("codex:gpt");
    fireEvent.change(screen.getByLabelText("Describe the workflow to draft"), { target: { value: "Add one more step" } });
    fireEvent.click(screen.getByLabelText("Send orchestration request"));
    await waitFor(() => expect(send).toHaveBeenCalled());
    const request = send.mock.calls[0][1];
    expect(request.model).toBe("codex:gpt");
    expect(request.sessionId).not.toBe("chat-old");
  });

  test("the composer disables a CLI after its credential is removed even if its models remain", async () => {
    localStorage.setItem("agentflow.orchestratorModel", "codex:gpt");
    render(<SopDesigner search="?surface=sop-designer&projectId=p1&workflowId=sop-a" canvas={canvas} />);
    const cli = await screen.findByRole("button", { name: "CLI" });
    await waitFor(() => expect(cli.textContent).toContain("Codex"));
    const original = read.getMockImplementation();
    read.mockImplementation(async (path) => {
      const data = await original(path);
      if (!path.startsWith("/api/assistant/models?")) return data;
      return { ...data, engines: data.engines.map((item) => item.id === "codex" ? { ...item, configured: false } : item) };
    });
    reply({ type: "agentflow-credentials-changed" });
    const refreshed = await screen.findByRole("button", { name: "CLI" });
    await waitFor(() => expect(refreshed.textContent).toContain("CodeBuddy"));
    fireEvent.click(refreshed);
    expect(await screen.findByRole("menuitemradio", { name: "CodeBuddy" })).toBeTruthy();
    expect(screen.getByRole("menuitemradio", { name: "Codex" }).getAttribute("aria-disabled")).toBe("true");
  });
});
