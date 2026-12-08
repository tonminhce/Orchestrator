import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const { read } = vi.hoisted(() => ({ read: vi.fn() }));
vi.mock("../src/api.js", async (original) => ({
  ...(await original()),
  api: read,
}));
import GenerationDiagnostics from "../src/GenerationDiagnostics.jsx";

const failure = {
  code: "RATE_LIMITED",
  phase: "provider",
  message: "Model service rate limit exceeded (429)",
  suggestion: "Try again later or check the model service rate limit settings.",
};
const report = {
  version: 1,
  generationId: "turn-one",
  sessionId: "session-one",
  status: "failed",
  startedAt: "2026-11-13T05:00:00Z",
  failure,
  attempts: [
    {
      id: "turn-one/1",
      engine: "codebuddy",
      cliVersion: "v2.185.0",
      model: "model-example",
      status: "failed",
      phase: "execution",
      exitCode: 7,
      events: [
        {
          kind: "error",
          message: "rate limit reached",
          statusCode: 429,
          requestId: "request-example",
          traceId: "trace-example",
          retryable: true,
        },
      ],
      stderr: ["Authorization: <redacted>"],
    },
  ],
};
beforeEach(() => {
  read.mockReset();
  read.mockResolvedValue(report);
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("generation diagnostics", () => {
  test("shows the failure and fetches details only on request", async () => {
    render(
      <GenerationDiagnostics
        sessionId="session-one"
        generationId="turn-one"
        failure={failure}
      />,
    );
    expect(screen.getByText(failure.message)).toBeInTheDocument();
    expect(read).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "View details" }));
    expect(await screen.findByText("request-example")).toBeInTheDocument();
    const details = screen.getByText("Latest model provider error").closest(".diagnostic-details");
    expect(details.firstElementChild).toHaveTextContent("HTTP 429");
    expect(details.firstElementChild).toHaveTextContent("rate limit reached");
    expect(screen.getByText("trace-example")).toBeInTheDocument();
    expect(screen.getByText("Exit code 7")).toBeInTheDocument();
    expect(screen.getByText("Attempt 1 · codebuddy v2.185.0")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Download diagnostics" })).toHaveAttribute(
      "href",
      "/api/assistant/sessions/session-one/generations/turn-one/diagnostics?download=1",
    );
    expect(screen.getByRole("button", { name: "View details" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
  });
  test("keeps private provider evidence inside authorized details when switching to a shared view", async () => {
    const props = {sessionId: "session-one", generationId: "turn-one", failure};
    const {rerender} = render(<GenerationDiagnostics {...props} />);
    expect(screen.queryByText("rate limit reached")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", {name: "View details"}));
    expect(await screen.findByText("rate limit reached")).toBeInTheDocument();
    rerender(<GenerationDiagnostics {...props} readOnly />);
    expect(screen.queryByText("rate limit reached")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", {name: "View details"})).not.toBeInTheDocument();
  });
  test("copies the report belonging to this failure even after a retry", async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    render(
      <GenerationDiagnostics
        sessionId="session-one"
        generationId="turn-one"
        failure={failure}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Copy diagnostics" }));
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Diagnostics copied",
    );
    expect(read).toHaveBeenCalledWith(
      "/api/assistant/sessions/session-one/generations/turn-one/diagnostics",
    );
    expect(JSON.parse(writeText.mock.calls[0][0])).toEqual(report);
  });
  test("offers a quiet on-demand entry during execution and refreshes it", async () => {
    read.mockResolvedValue({ ...report, status: "running", failure: null });
    render(
      <GenerationDiagnostics
        sessionId="session-one"
        generationId="turn-one"
        compact
      />,
    );
    expect(
      screen.queryByText(/No progress|Elapsed|90s/),
    ).not.toBeInTheDocument();
    expect(read).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Diagnostics" }));
    fireEvent.click(await screen.findByRole("button", { name: "Refresh diagnostics" }));
    await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
  });
  test("shows retrieval errors and ignores a late response from another turn", async () => {
    let resolve;
    read.mockReturnValueOnce(
      new Promise((done) => {
        resolve = done;
      }),
    );
    const { rerender } = render(
      <GenerationDiagnostics
        sessionId="session-one"
        generationId="turn-one"
        failure={failure}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "View details" }));
    rerender(
      <GenerationDiagnostics
        sessionId="session-two"
        generationId="turn-two"
        failure={failure}
      />,
    );
    resolve(report);
    await waitFor(() =>
      expect(screen.queryByText("request-example")).not.toBeInTheDocument(),
    );
    read.mockRejectedValueOnce(new Error("No diagnostic records are available for this turn"));
    fireEvent.click(screen.getByRole("button", { name: "View details" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "No diagnostic records are available for this turn",
    );
    expect(screen.getByRole("link", { name: "Download diagnostics" })).toHaveAttribute(
      "href",
      expect.stringContaining("session-two/generations/turn-two"),
    );
  });
  test("renders v2 assessment, environment, tool failures and timeline", async () => {
    read.mockResolvedValueOnce({
      ...report,
      version: 2,
      environment: {
        platformVersion: "v0.9.0",
        revision: "43265cd12345",
        os: "linux",
        arch: "amd64",
        instanceId: "api-prod-1",
      },
      termination: {
        code: "CHECKPOINT_LOST",
        message: "No heartbeat received from runtime instance for over 45s; generation interrupted",
      },
      assessment: {
        outcome: "termination_recorded",
        summary: "No heartbeat received from runtime instance for over 45s; generation interrupted",
        evidence: [
          "Tool tapd__stories_list (gateway/1, source: gateway) has a start record without an end record",
        ],
        unknowns: ["Only confirmed that the platform stopped persisting execution state"],
        nextSteps: ["Query server logs by environment.instanceId"],
      },
      tools: [
        {
          id: "gateway/1",
          source: "gateway",
          name: "tapd__stories_list",
          status: "unfinished",
          error: "upstream timeout",
        },
      ],
      timeline: [
        {
          at: "2026-11-13T05:00:01Z",
          source: "platform",
          kind: "generation.started",
        },
      ],
    });
    render(
      <GenerationDiagnostics
        sessionId="session-v2"
        generationId="turn-v2"
        failure={failure}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "View details" }));
    expect(await screen.findByText("api-prod-1")).toBeInTheDocument();
    expect(screen.getByText("CHECKPOINT_LOST")).toBeInTheDocument();
    expect(screen.getByText("tapd__stories_list")).toBeInTheDocument();
    expect(screen.getByText(/Activity timeline \(1 events\)/)).toBeInTheDocument();
  });
  test("read-only viewers see the failure without detail actions", () => {
    const { container, rerender } = render(
      <GenerationDiagnostics
        sessionId="session-one"
        generationId="turn-one"
        failure={failure}
        readOnly
      />,
    );
    expect(screen.getByText(failure.message)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "View details" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Download diagnostics" })).toBeNull();
    rerender(
      <GenerationDiagnostics
        sessionId="session-one"
        generationId="turn-two"
        compact
        readOnly
      />,
    );
    expect(container).toBeEmptyDOMElement();
    expect(read).not.toHaveBeenCalled();
  });
});
