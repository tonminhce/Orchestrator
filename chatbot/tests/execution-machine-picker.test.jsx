import React from "react";
import { render, screen } from "@testing-library/react";
import { describe, expect, test, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import ExecutionMachinePicker from "../src/ExecutionMachinePicker";

function fixture(overrides = {}) {
  const machines = [
    { id: "mac", name: "Dev Mac", status: "online" },
    { id: "linux", name: "Test Linux", status: "offline" },
  ];
  return {
    user: { id: 1 },
    ready: true,
    machinesReady: true,
    machines,
    availableMachines: machines,
    defaultRunnerId: "mac",
    selectMachine: vi.fn(),
    refreshMachines: vi.fn(),
    ...overrides,
  };
}

async function openPicker() {
  const trigger = screen.getByRole("button", { name: /^Runner:/ });
  trigger.getBoundingClientRect = () => ({
    top: 500,
    bottom: 528,
    left: 200,
    right: 420,
    width: 220,
    height: 28,
  });
  const user = userEvent.setup();
  await user.click(trigger);
  return { trigger, user };
}

describe("execution machine picker", () => {
  test("an existing empty cloud draft still offers machine selection", async () => {
    render(<ExecutionMachinePicker chat={fixture({session:{id:"draft",messages:[],executionTarget:{pool:"cloud"}}})} />);
    const { user } = await openPicker();
    await user.click(screen.getByRole("option", { name: /Test Linux.*Offline/ }));
  });
  test("shows the real personal default, searches bound machines and persists the choice", async () => {
    const chat = fixture();
    render(<ExecutionMachinePicker chat={chat} />);
    const { trigger, user } = await openPicker();
    expect(trigger).toHaveTextContent("Dev Mac");
    expect(trigger.querySelector(".connection-dot")).toHaveClass("online");
    expect(chat.refreshMachines).toHaveBeenCalledOnce();
    expect(screen.getByRole("option", { name: /Dev Mac/ })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await user.type(screen.getByRole("combobox"), "Linux");
    expect(
      screen.queryByRole("option", { name: /Orqestra cloud/ }),
    ).not.toBeInTheDocument();
    await user.clear(screen.getByRole("combobox"));
    await user.type(screen.getByRole("combobox"), "No such runner");
    expect(screen.getByText("No matching runners")).toBeInTheDocument();
    await user.clear(screen.getByRole("combobox"));
    await user.type(screen.getByRole("combobox"), "Linux");
    await user.click(screen.getByRole("option", { name: /Test Linux.*Offline/ }));
    expect(chat.selectMachine).toHaveBeenCalledWith("linux");
    expect(trigger).toHaveAttribute("aria-expanded", "false");
  });

  test("switches back to cloud and exposes machine management", async () => {
    const chat = fixture(),
      manage = vi.fn();
    render(<ExecutionMachinePicker chat={chat} onManage={manage} />);
    const { user } = await openPicker();
    await user.click(screen.getByRole("option", { name: /Orqestra cloud/ }));
    expect(chat.selectMachine).toHaveBeenCalledWith("");
    await openPicker();
    await user.click(screen.getByRole("option", { name: "Manage runners" }));
    expect(manage).toHaveBeenCalledOnce();
  });

  test("offers only cloud and selectable project machines", async () => {
    const shared = { id: "shared", name: "Project runner", status: "online", ownerUserId: 2 };
    const chat = fixture({ defaultRunnerId: "", availableMachines: [shared] });
    chat.machines = [...chat.machines, shared];
    render(<ExecutionMachinePicker chat={chat} />);
    await openPicker();
    expect(screen.getByRole("option", { name: /Orqestra cloud/ })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: /Project runner Shared with the project/ })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: /Dev Mac|Test Linux/ })).not.toBeInTheDocument();
  });

  test("keeps a workspace on its actual machine after the personal default changes", () => {
    render(
      <ExecutionMachinePicker
        chat={fixture({
          defaultRunnerId: "linux",
          session: { workspaceRunId: "workspace-1", executionTarget:{pool:"runner",runnerId:"mac"} },
          workspaceExecution: {
            executionMode: "runner",
            executionRunnerId: "mac",
          },
        })}
      />,
    );
    expect(screen.getByText("Dev Mac")).toBeInTheDocument();
    expect(screen.queryByText("Test Linux")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /^Runner:/ }),
    ).not.toBeInTheDocument();
  });

  test("shows a cloud workspace independently of the selected personal machine", () => {
    render(
      <ExecutionMachinePicker
        chat={fixture({
          session: { runId: "run-1",executionTarget:{pool:"cloud",runnerId:"platform-1"} },
          workspaceExecution: {
            executionMode: "runner",
            executionPool: "cloud",
            executionRunnerId: "platform-1",
          },
        })}
      />,
    );
    expect(screen.getByText("Orqestra cloud")).toBeInTheDocument();
    expect(screen.queryByText("Dev Mac")).not.toBeInTheDocument();
  });

  test("shows an SVG and ID for the actual sandbox as a non-clickable status label", async () => {
    const chat = fixture({
      session: { workspaceRunId: "workspace-1", executionTarget: { pool: "cloud" } },
      sandboxProfileId: "preferred",
      workspaceSandbox: { id: "mac-tools", driver: "seatbelt" },
    });
    const { container, rerender } = render(<ExecutionMachinePicker chat={chat} />);
    const native = container.querySelector(".machine-sandbox");
    expect(native).toBeTruthy();
    expect(native.tagName).toBe("SPAN");
    expect(native).toHaveTextContent("mac-tools");
    expect(native.querySelector("svg")).toHaveAttribute("data-icon", "sandbox-shield");
    expect(native).toHaveAttribute("title", "Lightweight system isolation-mac-tools");
    expect(screen.queryByRole("button", { name: /Workspace sandbox/ })).not.toBeInTheDocument();
    const user = userEvent.setup();
    await user.click(native);
    expect(screen.queryByRole("dialog", { name: "Workspace sandbox" })).not.toBeInTheDocument();

    rerender(<ExecutionMachinePicker chat={{ ...chat, workspaceSandbox: { id: "generic-docker", driver: "docker" } }} />);
    const docker = container.querySelector(".machine-sandbox");
    expect(docker).toHaveTextContent("generic-docker");
    expect(docker.querySelector("svg")).toHaveAttribute("data-icon", "sandbox-container");
    expect(docker).toHaveAttribute("title", "Docker-generic-docker");
    expect(container.textContent).not.toContain("mac-tools");

    rerender(<ExecutionMachinePicker chat={{ ...chat, workspaceSandbox: null }} />);
    expect(container.querySelector(".machine-sandbox")).toBeNull();
  });

  test.each(["busy", "machineSaving", "readOnly", "local"])(
    "disables changes when %s",
    (flag) => {
      render(<ExecutionMachinePicker chat={fixture({ [flag]: true })} />);
      expect(
        screen.getByRole("button", { name: /^Runner:/ }),
      ).toBeDisabled();
    },
  );

  test("reports a failed load and offers retry without pretending cloud is selected", async () => {
    const chat = fixture({ machinesReady: false, machineError: "Connection failed" });
    render(<ExecutionMachinePicker chat={chat} />);
    const { user, trigger } = await openPicker();
    expect(trigger).toHaveTextContent("Couldn't load runners");
    expect(
      screen.queryByRole("option", { name: /Orqestra cloud/ }),
    ).not.toBeInTheDocument();
    await user.click(screen.getByRole("option", { name: "Reload" }));
    expect(chat.refreshMachines).toHaveBeenCalledTimes(2);
  });

  test("Escape closes the menu and returns focus to the trigger", async () => {
    render(<ExecutionMachinePicker chat={fixture()} />);
    const { user, trigger } = await openPicker();
    await user.keyboard("{Escape}");
    expect(trigger).toHaveFocus();
    expect(trigger).toHaveAttribute("aria-expanded", "false");
  });
});
