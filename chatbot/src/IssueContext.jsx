import React, { useEffect, useState } from "react";
import HarnessIcon from "./HarnessIcon";
import { api } from "./api";
import { uiText } from "./display-copy.js";
import { Dialog } from "./ui";
export function issueHref(id, projectId) {
  return `/?projectId=${encodeURIComponent(projectId)}&issueId=${encodeURIComponent(id)}#/issues`;
}
export default function IssueContext({
  chat,
  open: controlledOpen,
  onClose,
  hideTrigger = false,
}) {
  const [issue, setIssue] = useState(null),
    [lookupUnavailable, setLookupUnavailable] = useState(false),
    [internalOpen, setInternalOpen] = useState(false),
    [query, setQuery] = useState(""),
    [rows, setRows] = useState([]),
    [next, setNext] = useState(0),
    [loading, setLoading] = useState(false),
    [saving, setSaving] = useState(false),
    [error, setError] = useState("");
  const open = controlledOpen ?? internalOpen;
  const issueUnavailable =
    (!!chat.session?.issueUnavailable &&
      (!chat.activeId || chat.session?.id === chat.activeId)) ||
    lookupUnavailable;
  const unavailable =
    !chat.projectId ||
    chat.busy ||
    (chat.activeId && !chat.session) ||
    chat.session?.shared ||
    chat.readOnly;
  function close() {
    setInternalOpen(false);
    setQuery("");
    onClose?.();
  }
  useEffect(() => {
    if (!open) setQuery("");
  }, [open]);
  useEffect(() => {
    let current = true;
    setIssue(null);
    setLookupUnavailable(false);
    if (chat.issueId && !chat.session?.issueUnavailable && (open || !hideTrigger))
      api(`/api/issues/${encodeURIComponent(chat.issueId)}`)
        .then((data) => {
          if (current) setIssue(data.issue || data);
        })
        .catch((err) => {
          if (current && (err?.status === 404 || err?.status === 403))
            setLookupUnavailable(true);
        });
    return () => {
      current = false;
    };
  }, [chat.issueId, chat.activeId, chat.session?.issueUnavailable, open, hideTrigger]);
  useEffect(() => {
    if (!open || unavailable) return;
    let current = true;
    setRows([]);
    setError("");
    setNext(0);
    setLoading(true);
    const timer = setTimeout(() => {
      api(
        "/api/assistant/references?" +
          new URLSearchParams({
            projectId: chat.projectId,
            type: "issue",
            q: query,
          }),
      )
        .then((data) => {
          if (current) {
            setRows(data.items || data);
            setNext(data.nextOffset || 0);
          }
        })
        .catch((e) => {
          if (current) setError(e.message);
        })
        .finally(() => {
          if (current) setLoading(false);
        });
    }, 150);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [open, chat.projectId, query, unavailable]);
  async function choose(id) {
    if (unavailable || saving) return;
    setSaving(true);
    try {
      if (await chat.linkIssue(id)) {
        close();
        setQuery("");
      }
    } finally {
      setSaving(false);
    }
  }
  async function more() {
    if (unavailable || loading) return;
    setLoading(true);
    try {
      const data = await api(
        "/api/assistant/references?" +
          new URLSearchParams({
            projectId: chat.projectId,
            type: "issue",
            q: query,
            offset: String(next),
          }),
      );
      setRows((old) => [...old, ...(data.items || data)]);
      setNext(data.nextOffset || 0);
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }
  return (
    <>
      {!hideTrigger ? (
        <>
          <button
            type="button"
            className={`context-pill issue-context${issueUnavailable ? " is-unavailable" : ""}`}
            title={
              chat.session?.shared
                ? uiText("Linked from the current run", "Requirement linked by this run")
                : issueUnavailable
                  ? uiText("Linked requirement unavailable. Click to link another or unlink", "Linked requirement unavailable; click to relink or unlink")
                  : uiText("Primary requirement for this conversation. Other @references apply only to the current message.", "Link a primary requirement to this conversation; other @mentions apply only to one message")
            }
            disabled={unavailable}
            onClick={() => setInternalOpen(true)}
          >
            <HarnessIcon name={issueUnavailable ? "warning" : "doc"} size={14} />
            <span data-i18n-skip={chat.issueId && !issueUnavailable ? "" : undefined}>
              {issueUnavailable ? "Linked requirement unavailable" : chat.issueId ? issue?.title || chat.issueId : "Linked requirements"}
            </span>
          </button>
          {chat.issueId && !issueUnavailable ? (
            <a
              className="issue-open"
              href={issueHref(chat.issueId, chat.projectId)}
              target="_blank"
              rel="noreferrer"
              title={uiText("Open the linked requirement", "Open linked requirement")}
              aria-label={uiText("Open the linked requirement", "Open linked requirement")}
            >
              <HarnessIcon name="preview-expand" size={13} />
            </a>
          ) : null}
        </>
      ) : null}
      {open ? (
        <Dialog title="Primary requirement" onClose={close}>
          <div className="issue-selector">
            <p className="issue-selector-desc">
              Linking a requirement is optional. The conversation will use its latest details.
            </p>
            {issueUnavailable ? (
              <div className="issue-current-card is-unavailable">
                <div className="issue-current-main">
                  <span className="issue-current-icon" aria-hidden="true">
                    <HarnessIcon name="warning" size={14} interactive={false} />
                  </span>
                  <p role="status">The linked requirement is unavailable. Unlink it or choose another.</p>
                </div>
                <button
                  type="button"
                  className="quiet-button issue-unlink-btn"
                  disabled={unavailable || saving}
                  onClick={() => choose("")}
                >
                  {saving ? "Unlinking…" : "Unlink"}
                </button>
              </div>
            ) : chat.issueId ? (
              <div className="issue-current-card">
                <div className="issue-current-main">
                  <span className="issue-current-icon" aria-hidden="true">
                    <HarnessIcon name="doc" size={14} interactive={false} />
                  </span>
                  <div className="issue-current-meta">
                    <span className="issue-current-label">Linked</span>
                    <a
                      className="issue-current-link"
                      href={issueHref(chat.issueId, chat.projectId)}
                      target="_blank"
                      rel="noreferrer"
                      data-i18n-skip=""
                    >
                      <span>{issue?.title || chat.issueId}</span>
                      <HarnessIcon name="preview-expand" size={12} interactive={false} aria-hidden="true" />
                    </a>
                  </div>
                </div>
                <button
                  type="button"
                  className="quiet-button issue-unlink-btn"
                  disabled={unavailable || saving}
                  onClick={() => choose("")}
                >
                  {saving ? "Unlinking…" : "Unlink"}
                </button>
              </div>
            ) : null}
            <div className="dialog-search issue-search-box">
              <HarnessIcon name="search" size={16} interactive={false} aria-hidden="true" />
              <input
                autoFocus
                aria-label={uiText("Search linked requirements", "Search requirements")}
                placeholder={uiText("Search requirements in this project…", "Search requirements in this project…")}
                value={query}
                disabled={unavailable || saving}
                onChange={(e) => setQuery(e.target.value)}
              />
              {query ? (
                <button
                  type="button"
                  className="issue-search-clear"
                  aria-label="Clear search"
                  title="Clear search"
                  disabled={unavailable || saving}
                  onClick={() => setQuery("")}
                >
                  <HarnessIcon name="close" size={13} interactive={false} />
                </button>
              ) : null}
            </div>
            {rows.length ? (
              <div className="issue-options">
                {rows.map((row) => {
                  const selected = chat.issueId === row.id && !issueUnavailable;
                  return (
                    <button
                      type="button"
                      key={row.id}
                      className={selected ? "is-selected" : undefined}
                      disabled={unavailable || saving}
                      onClick={() => choose(row.id)}
                      aria-pressed={selected}
                    >
                      <span className="issue-option-icon" aria-hidden="true">
                        <HarnessIcon name="doc" size={15} interactive={false} />
                      </span>
                      <span data-i18n-skip="">
                        <strong>{row.name}</strong>
                        <small>{row.id}</small>
                      </span>
                      {selected ? (
                        <span className="issue-option-badge">
                          <HarnessIcon name="check" size={12} interactive={false} />
                          Linked
                        </span>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            ) : null}
            {loading ? (
              <p className="issue-selector-status" role="status">
                <HarnessIcon name="arc-spinner" size={14} motion="busy" interactive={false} aria-hidden="true" />
                <span>Searching…</span>
              </p>
            ) : null}
            {!loading && !rows.length && !error ? (
              <p className="issue-selector-empty">No matching requirements. Create or import one in chat first.</p>
            ) : null}
            {error ? <p className="chat-error issue-selector-error" role="alert">{error}</p> : null}
            {next ? (
              <button
                type="button"
                className="quiet-button issue-load-more"
                disabled={loading || unavailable || saving}
                onClick={more}
              >
                Load more
              </button>
            ) : null}
          </div>
        </Dialog>
      ) : null}
    </>
  );
}
