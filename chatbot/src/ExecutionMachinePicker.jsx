import React, { useEffect, useRef, useState } from "react";
import HarnessIcon from "./HarnessIcon";
import { SelectMenu } from "./ui";
import { executionLocked } from "./execution-target";
import { sandboxDriverPresentation } from "./SandboxPicker";
import "./execution-machine-picker.css";

export default function ExecutionMachinePicker({ chat, onManage }) {
  const trigger = useRef(null);
  const [open, setOpen] = useState(false);
  const locked = executionLocked(chat.session);
  const disabled = !!(
    chat.busy ||
    chat.machineSaving ||
    chat.readOnly ||
    chat.local ||
    !chat.user ||
    chat.user.isGuest
  );
  useEffect(() => {
    if (disabled || locked) setOpen(false);
  }, [disabled, locked]);

  const execution = chat.session?.executionTarget;
  const runnerId = locked
    ? execution?.pool === "cloud"
      ? ""
      : execution?.runnerId || ""
    : chat.defaultRunnerId || "";
  const machine = chat.machines?.find((row) => row.id === runnerId);
  const known = locked ? !!execution : chat.machinesReady;
  const loadError = locked ? "" : chat.machineError;
  const label = !known
    ? loadError
      ? "Couldn't load runners"
      : "Loading runners…"
    : runnerId
      ? machine?.name || runnerId
      : "Orqestra cloud";
  const named = known && !!runnerId;
  const online =
    known &&
    (runnerId
      ? machine?.status === "online"
      : chat.cloudPool?.configured
        ? chat.cloudPool.online > 0
        : true);
  const location = !known
    ? ""
    : runnerId
      ? "Runs via Runner on the selected machine"
      : "Runs in the platform-managed execution environment";
  const title = locked
    ? loadError || `${location}. Conversation is bound to ${label}.`
    : chat.machineError || `${location ? location + ". " : ""}Execution location locks after the first message.`;
  const sandbox = chat.workspaceSandbox;
  const sandboxType = sandboxDriverPresentation(sandbox?.driver);
  const sandboxLabel = sandbox?.id ? `${sandboxType.label}-${sandbox.id}` : "";

  if (locked)
    return (
      <span className={`machine-context machine-fixed${sandboxLabel ? " has-sandbox" : ""}`}>
        <span className="machine-name" title={title}>
          <HarnessIcon name="server" size={13} interactive={false} />
          <span data-i18n-skip={named ? "" : undefined}>{label}</span>
          <HarnessIcon name="lock" size={11} interactive={false} />
        </span>
        {sandboxLabel ? (
          <span
            className="machine-sandbox"
            title={sandboxLabel}
          >
            <HarnessIcon name={sandboxType.icon} size={13} interactive={false} />
            <span data-i18n-skip="">{sandbox.id}</span>
          </span>
        ) : null}
      </span>
    );

  const options = chat.machinesReady
    ? [
        {
          id: "",
          label: "Orqestra cloud",
          system: true,
          icon: "server",
          description:
            chat.cloudPool?.configured && !chat.cloudPool.online
              ? "No runners online"
              : "Assigned and hosted by the platform",
        },
        ...(chat.availableMachines || []).map((row) => ({
          id: row.id,
          label: row.name || row.id,
          icon: "monitor",
          description: [
            row.ownerUserId && row.ownerUserId !== chat.user?.id ? "Shared with the project" : "",
            row.status === "online" ? "Online" : "Offline. Start it before running.",
          ].filter(Boolean).join(" · "),
        })),
      ]
    : [];

  return (
    <span className="menu-anchor machine-context">
      <button
        ref={trigger}
        type="button"
        className="context-pill machine-picker"
        title={title}
        aria-label={`Runner: ${label}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-busy={chat.machineSaving || undefined}
        disabled={disabled}
        onClick={() => {
          if (!open) void chat.refreshMachines?.();
          setOpen(!open);
        }}
      >
        <HarnessIcon name="server" size={13} interactive={false} />
        <span data-i18n-skip={named ? "" : undefined}>{label}</span>
        <i
          className={`connection-dot${online ? " online" : ""}`}
          aria-hidden="true"
        />
        <HarnessIcon name="chevron-down" size={12} interactive={false} />
      </button>
      <SelectMenu
        open={open}
        label="Conversation runner"
        value={chat.defaultRunnerId || ""}
        options={options}
        onSelect={(id) => void chat.selectMachine(id)}
        onClose={() => setOpen(false)}
        anchorRef={trigger}
        searchable
        emptyText={
          chat.machinesReady
            ? "No matching runners"
            : chat.machineError
              ? "Couldn't load runners. Try again."
              : "Loading runners"
        }
        actions={[
          {
            id: "refresh-machines",
            label: chat.machineError ? "Reload" : "Refresh runners",
            icon: "refresh",
            onSelect: chat.refreshMachines,
          },
          ...(onManage
            ? [
                {
                  id: "manage-machines",
                  label: "Manage runners",
                  icon: "settings",
                  onSelect: onManage,
                },
              ]
            : []),
        ]}
      />
    </span>
  );
}
