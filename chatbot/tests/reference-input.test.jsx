import React, { useState, useRef } from "react";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import ReferenceInput from "../src/ReferenceInput";
import { mountPromptEditor } from "../src/prompt-editor-entry";

afterEach(() => vi.unstubAllGlobals());
const skill = {
  type: "skill",
  id: "qa",
  name: "Test flow",
  projectId: "project-a",
};
function mockReferences(items = [skill]) {
  const fetch = vi.fn(async () => ({
    ok: true,
    status: 200,
    json: async () => ({ items }),
  }));
  vi.stubGlobal("fetch", fetch);
  return fetch;
}
function ConversationInput() {
  const [draft, setDraft] = useState({ text: "", references: [] });
  const [mention, setMention] = useState(null);
  const input = useRef(),
    editor = useRef();
  return (
    <div className="composer">
      <ReferenceInput
        ref={editor}
        editorRef={input}
        projectId="project-a"
        {...draft}
        mention={mention}
        onMentionChange={setMention}
        onChange={setDraft}
        textareaProps={{ "aria-label": "Message" }}
      />
      <button onClick={() => editor.current.openReferences()}>
        Reference a project asset
      </button>
    </div>
  );
}
test("conversation input uses @ search, keeps structured references and removes deleted mentions", async () => {
  const fetch = mockReferences();
  render(<ConversationInput />);
  const input = screen.getByRole("textbox", { name: "Message" });
  fireEvent.change(input, {
    target: { value: "Please use @Test", selectionStart: 16 },
  });
  await waitFor(() =>
    expect(
      screen.getByRole("option", { name: /Test flow/ }),
    ).toBeInTheDocument(),
  );
  fireEvent.click(screen.getByRole("option", { name: /Test flow/ }));
  expect(input.value).toContain("@Test flow");
  expect(
    screen.getByRole("button", { name: "Remove reference Test flow" }),
  ).toBeInTheDocument();
  const request = new URL(fetch.mock.calls[0][0], "http://localhost");
  expect(request.searchParams.get("projectId")).toBe("project-a");
  expect(request.searchParams.has("scope")).toBe(false);
  fireEvent.change(input, { target: { value: "Continue testing" } });
  expect(
    screen.queryByRole("button", { name: "Remove reference Test flow" }),
  ).not.toBeInTheDocument();
});

test("manual references omit unsupported types from mixed search results", async () => {
  mockReferences([skill, { type: "unknown", id: "unknown", name: "Unknown asset" }]);
  render(<ConversationInput />);
  fireEvent.click(screen.getByRole("button", { name: "Reference a project asset" }));
  expect(screen.getByRole("option", { name: /Skills/ })).toBeInTheDocument();
  const input = screen.getByRole("textbox", { name: "Message" });
  fireEvent.change(input, { target: { value: "@Test", selectionStart: 5 } });
  await waitFor(() =>
    expect(
      screen.getByRole("option", { name: /Test flow/ }),
    ).toBeInTheDocument(),
  );
  expect(
    screen.queryByRole("option", { name: /Unknown asset/ }),
  ).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("option", { name: /Test flow/ }));
  expect(
    screen.getByRole("button", { name: "Remove reference Test flow" }),
  ).toBeInTheDocument();
});

test("Escape closes the picker without bubbling into the surrounding modal", async () => {
  mockReferences();
  render(<ConversationInput />);
  const input = screen.getByRole("textbox", { name: "Message" });
  let bubbled = 0;
  const onDocumentKeyDown = (event) => {
    if (event.key === "Escape") bubbled++;
  };
  document.addEventListener("keydown", onDocumentKeyDown);
  try {
    fireEvent.change(input, { target: { value: "@Test", selectionStart: 5 } });
    fireEvent.click(input);
    await waitFor(() =>
      expect(
        screen.getByRole("option", { name: /Test flow/ }),
      ).toBeInTheDocument(),
    );
    fireEvent.keyDown(input, { key: "Escape", bubbles: true });
    expect(
      screen.queryByRole("option", { name: /Test flow/ }),
    ).not.toBeInTheDocument();
    expect(bubbled).toBe(0);
    fireEvent.change(input, { target: { value: "@Te", selectionStart: 3 } });
    await waitFor(() =>
      expect(
        screen.getByRole("option", { name: /Test flow/ }),
      ).toBeInTheDocument(),
    );
    const option = screen.getByRole("option", { name: /Test flow/ });
    option.focus();
    fireEvent.keyDown(option, { key: "Escape", bubbles: true });
    expect(
      screen.queryByRole("option", { name: /Test flow/ }),
    ).not.toBeInTheDocument();
    expect(bubbled).toBe(0);
  } finally {
    document.removeEventListener("keydown", onDocumentKeyDown);
  }
});

test("Escape stays dismissed through selection events until the caret or draft changes", async () => {
  mockReferences();
  render(<ConversationInput />);
  const input = screen.getByRole("textbox", { name: "Message" });
  act(() => input.focus());
  fireEvent.change(input, {
    target: { value: "@Test", selectionStart: 5 },
  });
  await screen.findByRole("option", { name: /Test flow/ });
  fireEvent.keyDown(input, { key: "Escape" });
  fireEvent.keyUp(input, { key: "Escape" });
  fireEvent.select(input);
  expect(input).toHaveAttribute("aria-expanded", "false");
  expect(input).toHaveFocus();
  expect(input.value).toBe("@Test");

  // A deliberate caret movement or input must still reopen suggestions.
  input.setSelectionRange(2, 2);
  fireEvent.select(input);
  expect(input).toHaveAttribute("aria-expanded", "true");
  await screen.findByRole("option", { name: /Test flow/ });
  const search = screen.getByRole("textbox", { name: "Search assets" });
  act(() => search.focus());
  fireEvent.keyDown(search, { key: "Escape" });
  fireEvent.keyUp(input, { key: "Escape" });
  fireEvent.select(input);
  expect(input).toHaveAttribute("aria-expanded", "false");
  expect(input).toHaveFocus();

  // Explicitly clicking the same position must reopen the picker too.
  fireEvent.click(input);
  expect(input).toHaveAttribute("aria-expanded", "true");
  fireEvent.keyDown(input, { key: "Escape" });
  fireEvent.keyUp(input, { key: "Escape" });
  fireEvent.select(input);
  expect(input).toHaveAttribute("aria-expanded", "false");

  fireEvent.change(input, {
    target: { value: "@Te", selectionStart: 3 },
  });
  expect(input).toHaveAttribute("aria-expanded", "true");
});

test("native scheduled editor mounts the shared picker, restores assets and clears stale state on reopening", async () => {
  mockReferences();
  const host = document.createElement("div");
  document.body.append(host);
  const changes = vi.fn();
  let editor;
  act(() => {
    editor = mountPromptEditor(host, {
      value: { projectId: "project-a", text: "Check", references: [] },
      onChange: changes,
    });
  });
  try {
    const ui = within(host.shadowRoot);
    fireEvent.click(ui.getByRole("button", { name: /Reference a project asset/ }));
    fireEvent.click(ui.getByRole("option", { name: /Skills/ }));
    await waitFor(() =>
      expect(ui.getByRole("option", { name: /Test flow/ })).toBeInTheDocument(),
    );
    fireEvent.click(ui.getByRole("option", { name: /Test flow/ }));
    expect(changes.mock.lastCall[0].references).toEqual([skill]);
    expect(editor.getValue().text).toContain("@Test flow");
    expect(
      ui.queryByRole("button", { name: "Remove reference Test flow" }),
    ).not.toBeInTheDocument();
    fireEvent.change(ui.getByRole("textbox", { name: "Prompt" }), {
      target: { value: "Check", selectionStart: 5 },
    });
    expect(editor.getValue().references).toEqual([]);
    act(() =>
      editor.setValue({
        projectId: "project-b",
        text: "Another task",
        references: [skill],
      }),
    );
    expect(ui.getByRole("textbox", { name: "Prompt" }).value).toBe(
      "Another task",
    );
    expect(
      ui.queryByRole("button", { name: "Remove reference Test flow" }),
    ).not.toBeInTheDocument();
    act(() =>
      editor.setValue({
        projectId: "project-b",
        text: "New task",
        references: [],
      }),
    );
    expect(
      ui.queryByRole("button", { name: "Remove reference Test flow" }),
    ).not.toBeInTheDocument();
  } finally {
    act(() => editor.destroy());
    host.remove();
  }
});

test("shared subscriptions display pinned references without allowing replacement", async () => {
  const fetch = mockReferences();
  const host = document.createElement("div");
  document.body.append(host);
  let editor;
  act(() => {
    editor = mountPromptEditor(host, {
      value: {
        projectId: "project-a",
        text: "Pinned shared prompt @Test flow",
        references: [skill],
        readOnly: true,
      },
      onChange: vi.fn(),
    });
  });
  try {
    const ui = within(host.shadowRoot),
      input = ui.getByRole("textbox", { name: "Prompt" });
    expect(input.readOnly).toBe(true);
    expect(input.value).toContain("@Test flow");
    expect(
      ui.queryByRole("button", { name: /Reference a project asset|Remove reference/ }),
    ).not.toBeInTheDocument();
    fireEvent.click(input);
    expect(ui.queryByRole("dialog")).not.toBeInTheDocument();
    expect(fetch).not.toHaveBeenCalled();
    expect(editor.getValue().references).toEqual([skill]);
  } finally {
    act(() => editor.destroy());
    host.remove();
  }
});

test("scheduled picker exposes the same six categories as the homepage", async () => {
  const fetch = mockReferences([
    skill,
    { type: "issue", id: "i1", name: "Test requirement" },
    { type: "repository", id: "r1", name: "Test repository" },
  ]);
  const host = document.createElement("div");
  document.body.append(host);
  let editor;
  act(() => {
    editor = mountPromptEditor(host, {
      value: { projectId: "project-a", text: "", references: [] },
      onChange: vi.fn(),
    });
  });
  try {
    const ui = within(host.shadowRoot);
    fireEvent.click(ui.getByRole("button", { name: /Reference a project asset/ }));
    expect(ui.getAllByRole("option")).toHaveLength(6);
    fireEvent.change(ui.getByRole("textbox", { name: "Prompt" }), {
      target: { value: "@Test", selectionStart: 5 },
    });
    await waitFor(() =>
      expect(ui.getByRole("option", { name: /Test flow/ })).toBeInTheDocument(),
    );
    expect(ui.getAllByRole("option")).toHaveLength(3);
    const url = new URL(fetch.mock.calls.at(-1)[0], "http://localhost");
    expect(url.searchParams.get("projectId")).toBe("project-a");
    expect(url.searchParams.has("scope")).toBe(false);
    expect(
      ui.queryByRole("button", { name: "Back to all reference categories" }),
    ).not.toBeInTheDocument();
  } finally {
    act(() => editor.destroy());
    host.remove();
  }
});

test("Shadow DOM Escape contains picker events from the toolbar and options, then allows modal dismissal", async () => {
  mockReferences();
  const host = document.createElement("div");
  document.body.append(host);
  let editor;
  let escaped = 0;
  const globalEscape = (event) => {
    if (event.key === "Escape") escaped++;
  };
  document.addEventListener("keydown", globalEscape);
  act(() => {
    editor = mountPromptEditor(host, {
      value: { projectId: "project-a", text: "Unsaved draft", references: [] },
      onChange: vi.fn(),
    });
  });
  try {
    const ui = within(host.shadowRoot),
      button = ui.getByRole("button", { name: /Reference a project asset/ });
    fireEvent.click(button);
    button.focus();
    fireEvent.keyDown(button, { key: "Escape", bubbles: true, composed: true });
    expect(escaped).toBe(0);
    expect(button).toHaveAttribute("aria-expanded", "false");
    expect(host.shadowRoot.activeElement).toBe(button);
    fireEvent.click(button);
    const option = ui.getByRole("option", { name: /Skills/ });
    option.focus();
    fireEvent.keyDown(option, { key: "Escape", bubbles: true, composed: true });
    expect(escaped).toBe(0);
    expect(host.shadowRoot.activeElement).toBe(button);
    expect(editor.getValue().text).toBe("Unsaved draft");
    fireEvent.keyDown(button, { key: "Escape", bubbles: true, composed: true });
    expect(escaped).toBe(1);

    const input = ui.getByRole("textbox", { name: "Prompt" });
    act(() => input.focus());
    fireEvent.change(input, {
      target: { value: "Unsaved draft @Test", selectionStart: 19 },
    });
    await ui.findByRole("option", { name: /Test flow/ });
    fireEvent.keyDown(input, { key: "Escape", bubbles: true, composed: true });
    fireEvent.keyUp(input, { key: "Escape", bubbles: true, composed: true });
    fireEvent.select(input);
    expect(escaped).toBe(1);
    expect(input).toHaveAttribute("aria-expanded", "false");
    expect(host.shadowRoot.activeElement).toBe(input);
    expect(editor.getValue().text).toBe("Unsaved draft @Test");

    fireEvent.click(button);
    expect(input).toHaveAttribute("aria-expanded", "true");
    fireEvent.keyDown(input, { key: "Escape", bubbles: true, composed: true });
    fireEvent.keyUp(button, { key: "Escape", bubbles: true, composed: true });
    expect(escaped).toBe(1);
    expect(input).toHaveAttribute("aria-expanded", "false");
    expect(host.shadowRoot.activeElement).toBe(button);

    fireEvent.click(input);
    await ui.findByRole("option", { name: /Test flow/ });
    const search = ui.getByRole("textbox", { name: "Search assets" });
    act(() => search.focus());
    fireEvent.keyDown(search, { key: "Escape", bubbles: true, composed: true });
    expect(escaped).toBe(1);
    expect(host.shadowRoot.activeElement).toBe(button);
    fireEvent.keyUp(input, { key: "Escape", bubbles: true, composed: true });
    fireEvent.select(input);
    expect(input).toHaveAttribute("aria-expanded", "false");
    fireEvent.keyDown(input, { key: "Escape", bubbles: true, composed: true });
    expect(escaped).toBe(2);
  } finally {
    document.removeEventListener("keydown", globalEscape);
    act(() => editor.destroy());
    host.remove();
  }
});

test("scheduled editor keeps legacy references without rendering chips", () => {
  const host = document.createElement("div");
  document.body.append(host);
  let editor;
  const legacy = { type: "issue", id: "old-issue", name: "Old requirement" };
  act(() => {
    editor = mountPromptEditor(host, {
      value: {
        projectId: "project-a",
        text: "Old prompt",
        references: [legacy, skill],
      },
      onChange: vi.fn(),
    });
  });
  try {
    const ui = within(host.shadowRoot);
    expect(editor.getValue().text).toBe("Old prompt");
    expect(
      ui.queryByRole("button", { name: /Remove reference/ }),
    ).not.toBeInTheDocument();
    expect(editor.getValue().references).toEqual([legacy, skill]);
    expect(editor.getValue().text).toBe("Old prompt");
  } finally {
    act(() => editor.destroy());
    host.remove();
  }
});

test("structured references deduplicate and stop at twelve while plain @ stays text", async () => {
  mockReferences();
  const host = document.createElement("div");
  document.body.append(host);
  let editor;
  const refs = Array.from({ length: 12 }, (_, index) => ({
    ...skill,
    id: `s${index}`,
  }));
  const onError = vi.fn();
  act(() => {
    editor = mountPromptEditor(host, {
      value: { projectId: "project-a", text: "Draft", references: refs },
      onChange: vi.fn(),
      onError,
    });
  });
  try {
    const ui = within(host.shadowRoot),
      input = ui.getByRole("textbox", { name: "Prompt" });
    fireEvent.change(input, {
      target: { value: "@Unselected", selectionStart: 11 },
    });
    expect(editor.getValue().references).toHaveLength(12);
    fireEvent.change(input, { target: { value: "@Test", selectionStart: 5 } });
    await waitFor(() =>
      expect(ui.getByRole("option", { name: /Test flow/ })).toBeInTheDocument(),
    );
    fireEvent.click(ui.getByRole("option", { name: /Test flow/ }));
    expect(onError).toHaveBeenCalledWith(expect.stringContaining("12"));
    expect(editor.getValue().references).toHaveLength(12);
    act(() =>
      editor.setValue({
        projectId: "project-a",
        text: "Draft",
        references: [skill],
        scope: "dedup",
      }),
    );
    fireEvent.click(ui.getByRole("button", { name: /Reference a project asset/ }));
    fireEvent.click(ui.getByRole("option", { name: /Skills/ }));
    await waitFor(() =>
      expect(ui.getByRole("option", { name: /Test flow/ })).toBeInTheDocument(),
    );
    fireEvent.click(ui.getByRole("option", { name: /Test flow/ }));
    expect(editor.getValue().references).toEqual([skill]);
  } finally {
    act(() => editor.destroy());
    host.remove();
  }
});
