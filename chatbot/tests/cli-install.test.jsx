import { readFileSync } from "node:fs";
import path from "node:path";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { CLIInstallAction, cliInstallHint, displayCLIInstallNotice, isCLIInstallNotice } from "../src/cli-install.jsx";

afterEach(() => {
  sessionStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function jsonResponse(body, status = 200) {
  return { ok: status < 400, status, json: async () => body };
}

test("offers install only for a missing CLI failure", () => {
  expect(cliInstallHint("Set your own CodeBuddy API key in Personal settings first")).toBeNull();
  expect(
    cliInstallHint(
      "Claude Code (claude-code) is not installed on this server. Install it to use it in this conversation.",
    ),
  ).toEqual({ label: "Claude Code", engine: "claude-code" });
});

test("shows English installation progress, retry, and completion notices", async () => {
  const previous = document.documentElement.dataset.lang;
  document.documentElement.dataset.lang = "en";
  const error = "Could not download the installation script (HTTP 503)";
  const startedAt = new Date(Date.now() - 5000).toISOString();
  const fetchMock = vi.fn()
    .mockResolvedValueOnce(jsonResponse({ engine: "pi", status: "missing" }))
    .mockResolvedValueOnce(jsonResponse({ engine: "pi", status: "installing", phase: "downloading", downloadedBytes: 512, totalBytes: 1024, startedAt }, 202))
    .mockResolvedValueOnce(jsonResponse({ engine: "pi", status: "failed", phase: "downloading", error }))
    .mockResolvedValueOnce(jsonResponse({ engine: "pi", status: "installed" }));
  vi.stubGlobal("fetch", fetchMock);
  try {
    const done = vi.fn();
    const action = userEvent.setup();
    render(<CLIInstallAction executor={{ engine: "pi", label: "Pi" }} onResult={done} />);
    await action.click(await screen.findByRole("button", { name: "Install Pi" }));
    expect(screen.getByRole("progressbar", { name: "Installation script download progress" })).toHaveAttribute("aria-valuenow", "512");
    expect(screen.getByText("Downloading the installation script…")).toBeInTheDocument();
    expect(screen.getByText(/Elapsed time:/)).toBeInTheDocument();
    expect(await screen.findByText(error, {}, { timeout: 2500 })).toBeInTheDocument();
    expect(screen.getByText("Download and installation failed")).toBeInTheDocument();
    await action.click(screen.getByRole("button", { name: "Retry installation" }));
    expect(screen.getByText("Pi is installed. Send your message again.")).toBeInTheDocument();
    expect(done).toHaveBeenCalledWith("Pi Installed. Send the message again.", "pi");
    expect(displayCLIInstallNotice("Pi Installed. Send the message again.")).toBe("Pi is installed. Send your message again.");
  } finally {
    if (previous) document.documentElement.dataset.lang = previous;
    else delete document.documentElement.dataset.lang;
  }
});

test("acknowledges the click, follows the install and asks to send again", async () => {
  let acknowledge;
  const submission = new Promise((resolve) => { acknowledge = resolve; });
  let started = false;
  const fetchMock = vi.fn(async (_url, options) => {
    if (options?.method === "POST") {
      started = true;
      return submission;
    }
    return jsonResponse({ engine: "opencode", status: started ? "installed" : "missing" });
  });
  vi.stubGlobal("fetch", fetchMock);
  const done = vi.fn();
  render(
    <CLIInstallAction
      text="OpenCode (opencode) is not installed on this server. Install it to use it in this conversation."
      onResult={done}
    />,
  );
  const install = await screen.findByRole("button", { name: "Install OpenCode" });
  await userEvent.click(install);
  expect(screen.getByText("Submitting the install…")).toBeInTheDocument();
  expect(fetchMock).toHaveBeenCalledWith(
    "/api/assistant/cli-install",
    expect.objectContaining({
      method: "POST",
      credentials: "same-origin",
      headers: expect.objectContaining({ Prefer: "respond-async" }),
    }),
  );
  expect(JSON.parse(fetchMock.mock.calls.find((call) => call[1]?.method === "POST")[1].body)).toEqual({
    engine: "opencode",
  });
  acknowledge(jsonResponse({
    engine: "opencode", status: "installing", phase: "installing",
    startedAt: new Date(Date.now() - 8000).toISOString(),
  }, 202));
  expect(await screen.findByText("Downloading and installing OpenCode…")).toBeInTheDocument();
  expect(screen.getByText(/Elapsed time:/)).toBeInTheDocument();
  expect(screen.getByRole("progressbar")).not.toHaveAttribute("aria-valuenow");
  expect(screen.queryByRole("button", { name: "Install OpenCode" })).toBeNull();
  expect(screen.getByText("The install continues on the server; closing the page won't interrupt it.")).toBeInTheDocument();
  await waitFor(() => expect(done).toHaveBeenCalledWith("OpenCode Installed. Send the message again.", "opencode"),
    { timeout: 2500 });
  expect(fetchMock.mock.calls.filter(([, options]) => options?.method === "POST")).toHaveLength(1);
});

test("restores a measured download from the server and follows the change to verification", async () => {
  let checks = 0;
  const fetchMock = vi.fn(async () => jsonResponse(++checks === 1
    ? { engine: "cursor", status: "installing", phase: "downloading", downloadedBytes: 512, totalBytes: 1024 }
    : { engine: "cursor", status: "installing", phase: "verifying" }));
  vi.stubGlobal("fetch", fetchMock);
  render(<CLIInstallAction executor={{ engine: "cursor", label: "Cursor CLI" }} />);

  const bar = await screen.findByRole("progressbar", { name: "Installation script download progress" });
  expect(bar).toHaveAttribute("aria-valuenow", "512");
  expect(bar).toHaveAttribute("aria-valuemax", "1024");
  expect(screen.getByText("512 B / 1 KB")).toBeInTheDocument();
  expect(screen.queryByRole("button")).toBeNull();
  await screen.findByText("Verifying Cursor CLI…", {}, { timeout: 2500 });
  expect(screen.getByRole("progressbar")).not.toHaveAttribute("aria-valuenow");
  expect(fetchMock.mock.calls.every(([, options]) => !options?.method)).toBe(true);
});

test("shows that the server is being checked before offering an install", () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(() => new Promise(() => {})),
  );
  render(
    <CLIInstallAction text="Pi (pi) is not installed on this server. Install it to use it in this conversation." />,
  );
  expect(screen.getByText("Checking the install status…")).toBeInTheDocument();
  expect(screen.queryByRole("button")).toBeNull();
});

test("recovers the server result when the install request times out", async () => {
  let started = false;
  const done = vi.fn();
  vi.stubGlobal("fetch", vi.fn(async (_url, options) => {
    if (options?.method === "POST") {
      started = true;
      return jsonResponse(null, 504);
    }
    return jsonResponse({ engine: "cursor", status: started ? "installed" : "missing" });
  }));
  render(
    <CLIInstallAction
      text="Cursor CLI (cursor) is not installed on this server. Install it to use it in this conversation."
      onResult={done}
    />,
  );
  const install = await screen.findByRole("button", { name: "Install Cursor CLI" });
  await waitFor(() => expect(install).toBeEnabled());
  await userEvent.click(install);
  await waitFor(() => expect(done).toHaveBeenCalledWith("Cursor CLI Installed. Send the message again.", "cursor"));
  expect(screen.queryByText(/504/)).toBeNull();
});

test("a reload confirms a remembered install with the server", () => {
  sessionStorage.setItem("orqestra.cli-install.opencode", "installing");
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  render(
    <CLIInstallAction text="OpenCode (opencode) is not installed on this server. Install it to use it in this conversation." />,
  );
  expect(screen.getByText("Confirming the install status…")).toBeInTheDocument();
  expect(screen.queryByRole("button")).toBeNull();
});

test("a finished install replaces the generation failure", async () => {
  const done = vi.fn();
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => jsonResponse({ engine: "opencode", status: "installed" })),
  );
  render(
    <CLIInstallAction
      text="OpenCode (opencode) is not installed on this server. Install it to use it in this conversation."
      onResult={done}
    />,
  );
  await waitFor(() => expect(done).toHaveBeenCalledWith("OpenCode Installed. Send the message again.", "opencode"));
});

test("shows the failed stage and lets the user retry", async () => {
  let attempts = 0;
  const error = "Installation failed: registry unreachable";
  const done = vi.fn();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url, options) => {
      if (options?.method === "POST") {
        attempts += 1;
        return attempts === 1
          ? jsonResponse({ engine: "pi", status: "installing", phase: "installing" }, 202)
          : jsonResponse({ engine: "pi", status: "installed" });
      }
      return jsonResponse(attempts
        ? { engine: "pi", status: "failed", phase: "installing", error }
        : { engine: "pi", status: "missing" });
    }),
  );
  render(
    <CLIInstallAction text="Pi (pi) is not installed on this server. Install it to use it in this conversation." onResult={done} />,
  );
  const install = await screen.findByRole("button", { name: "Install Pi" });
  await waitFor(() => expect(install).toBeEnabled());
  await userEvent.click(install);
  expect(await screen.findByText(error, {}, { timeout: 2500 })).toBeInTheDocument();
  expect(screen.getByText("Download and install failed")).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Retry install" }));
  await waitFor(() => expect(done).toHaveBeenCalledWith("Pi Installed. Send the message again.", "pi"));
  expect(attempts).toBe(2);
});

test("a failed status request offers another check before it offers installation", async () => {
  const fetchMock = vi.fn()
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValue(jsonResponse({ engine: "pi", status: "missing" }));
  vi.stubGlobal("fetch", fetchMock);
  render(<CLIInstallAction executor={{ engine: "pi", label: "Pi" }} />);
  await userEvent.click(await screen.findByRole("button", { name: "Check again" }));
  expect(await screen.findByRole("button", { name: "Install Pi" })).toBeEnabled();
  expect(fetchMock.mock.calls.every(([, options]) => !options?.method)).toBe(true);
});

test("the install action and its notice are English in English mode", async () => {
  const previousLang = document.documentElement.dataset.lang;
  document.documentElement.dataset.lang = "en";
  window.eval(readFileSync(path.resolve(process.cwd(), "../web/i18n-en.js"), "utf8"));
  window.eval(readFileSync(path.resolve(process.cwd(), "../web/i18n.js"), "utf8"));
  let acknowledge;
  const submission = new Promise((resolve) => { acknowledge = resolve; });
  let started = false;
  vi.stubGlobal("fetch", vi.fn(async (_url, options) => {
    if (options?.method === "POST") {
      started = true;
      return submission;
    }
    return jsonResponse({ engine: "opencode", status: started ? "installed" : "missing" });
  }));
  const done = vi.fn();
  const view = render(
    <CLIInstallAction
      text="OpenCode (opencode) is not installed on this server. Install it to use it in this conversation."
      onResult={done}
    />,
  );
  try {
    const install = await screen.findByRole("button", { name: "Install OpenCode" });
    await userEvent.click(install);
    acknowledge(jsonResponse({
      engine: "opencode", status: "installing", phase: "installing",
      startedAt: new Date(Date.now() - 8000).toISOString(),
    }, 202));
    await waitFor(() => expect(done).toHaveBeenCalledWith(
      "OpenCode Installed. Send the message again.", "opencode",
    ), { timeout: 2500 });
    expect(isCLIInstallNotice("OpenCode installed. Send your message again.")).toBe(true);
    expect(isCLIInstallNotice("OpenCode Installed. Send the message again.")).toBe(true);
    expect(displayCLIInstallNotice("OpenCode Installed. Send the message again.")).toBe("OpenCode is installed. Send your message again.");
    expect(displayCLIInstallNotice("OpenCode installed. Send your message again.")).toBe("OpenCode installed. Send your message again.");
    expect(isCLIInstallNotice("Something else went wrong.")).toBe(false);
  } finally {
    view.unmount();
    document.documentElement.dataset.lang = previousLang || "";
  }
});
