import React, { useState, useRef } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import ReferenceInput from "./ReferenceInput";
import { uiText } from "./display-copy.js";
import inputStyles from "./reference-input.css?inline";
import mentionStyles from "./mention-context.css?inline";
import iconStyles from "./harness-icons.css?inline";
import styles from "./prompt-editor.css?inline";

function PromptEditor({ value, onChange, onError }) {
  const [mention, setMention] = useState(null);
  const input = useRef(null),
    editor = useRef(null);
  return (
    <div className="chat-shell schedule-prompt-shell">
      <label htmlFor="schedule-prompt">Prompt</label>
      <div
        className="composer"
        onKeyDown={(event) => {
          if (event.key === "Escape") editor.current?.keyDown(event);
        }}
      >
        <ReferenceInput
          ref={editor}
          editorRef={input}
          projectId={value.projectId}
          text={value.text}
          references={value.references || []}
          showReferenceChips={false}
          mention={mention}
          referencesReadOnly={value.readOnly}
          onMentionChange={setMention}
          onChange={onChange}
          onError={onError}
          textareaProps={{
            id: "schedule-prompt",
            "aria-label": "Prompt",
            "aria-describedby": "schedule-prompt-hint",
            rows: 4,
            placeholder:
              "What the assistant should do when due, executed verbatim. e.g. Bind repositories to backlog items where the repo is clear; mark uncertain ones as ignored.",
            readOnly: value.readOnly,
            required: !value.readOnly,
          }}
        />
        <footer className="prompt-toolbar">
          {value.readOnly ? (
            <span>The prompt and referenced assets are maintained by the shared task version</span>
          ) : (
            <button
              type="button"
              aria-haspopup="dialog"
              aria-expanded={!!mention}
              onClick={(event) =>
                editor.current.openReferences(event.currentTarget)
              }
            >
              + Reference a project asset
            </button>
          )}
        </footer>
      </div>
      <p id="schedule-prompt-hint" className="schedule-field-hint">
        {uiText(
          "When due, the prompt runs with the same full permissions as the home AI chat: it can read and write the platform, start LOOPs, and use workspaces and the browser.",
          "Runs at the scheduled time with the same full permissions as main AI chat — can read/write platform data, start LOOPs, and use workspaces and browser.",
        )}
      </p>
    </div>
  );
}

// A small adapter lets the native settings form mount exactly the same React
// editor as the workbench, without importing the conversation application.
export function mountPromptEditor(host, { value, onChange, onError }) {
  const shadow =
    host.shadowRoot ||
    host.attachShadow({ mode: "open", delegatesFocus: true });
  shadow.replaceChildren();
  const style = document.createElement("style"),
    container = document.createElement("div");
  style.textContent = inputStyles + mentionStyles + iconStyles + styles;
  shadow.append(style, container);
  window.lfTranslateRoot?.(shadow);
  const root = createRoot(container);
  let current = value,
    revision = 0,
    destroyed = false;
  function paint() {
    root.render(
      <PromptEditor
        key={revision}
        value={current}
        onError={onError}
        onChange={(draft) => {
          current = { ...current, ...draft };
          paint();
          onChange(draft);
        }}
      />,
    );
  }
  flushSync(paint);
  return {
    setValue(next) {
      if (destroyed) return;
      if (next.projectId !== current.projectId || next.scope !== current.scope)
        revision++;
      current = next;
      flushSync(paint);
    },
    getValue() {
      return current;
    },
    focus() {
      shadow.querySelector("textarea")?.focus();
    },
    destroy() {
      destroyed = true;
      root.unmount();
      shadow.replaceChildren();
    },
  };
}
window.OrqestraPromptEditor = { mount: mountPromptEditor };
window.dispatchEvent(new Event("orqestra-prompt-editor-ready"));
