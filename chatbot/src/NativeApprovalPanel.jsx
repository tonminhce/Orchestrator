import React, { useEffect, useState } from "react";
import HarnessIcon from "./HarnessIcon";
import "./native-approval.css";

// The text the speaker is asked to approve, kept byte-for-byte as the server
// sent it: the server already redacted it, so reformatting could only leak or
// mislead.
export function approvalCommandText(input) {
  const command = input?.command ?? input?.cmd ?? input?.commands;
  if (typeof command === "string") return command;
  if (Array.isArray(command)) return command.map(String).join(" ");
  return JSON.stringify(input, null, 2);
}

export function hasHiddenFields(text) {
  return /\[redacted\]/.test(String(text || ""));
}

const repoWrites = {
  "GitHub CLI \u5199\u64cd\u4f5c": "GitHub CLI write",
  "GitHub API \u5199\u8bf7\u6c42": "GitHub API write",
  "GitLab CLI \u5199\u64cd\u4f5c": "GitLab CLI write",
  "GitLab API \u5199\u8bf7\u6c42": "GitLab API write",
  "Gitea CLI \u5199\u64cd\u4f5c": "Gitea CLI write",
};
const releases = { "\u53d1\u5e03\u8f6f\u4ef6\u5305": "Publish package", "\u63a8\u9001\u955c\u50cf": "Push container image" };
// Legacy servers may emit Chinese external-write labels and append a
// hidden-fields note to MCP write summaries. Normalize both to English while
// preserving the user-configured MCP server and tool names.
const summaryLabels = {
  ...repoWrites,
  "HTTP \u5199\u8bf7\u6c42": "HTTP write request",
  ...releases,
  "\u96c6\u7fa4\u6216\u57fa\u7840\u8bbe\u65bd\u53d8\u66f4": "Cluster or infrastructure change",
  "\u77e5\u8bc6\u5e93\u5199\u5165\u64cd\u4f5c\uff1a": "Knowledge base write: ",
};
const hiddenFieldsNote = /\uff08(\d+) \u4e2a\u5b57\u6bb5\u5df2\u9690\u85cf\uff1a(.*)\uff09$/;

export function localizedSummary(summary) {
  const text = String(summary || "").trim();
  const note = text.match(hiddenFieldsNote);
  const body = note ? text.slice(0, note.index) : text;
  const prefix = body.includes(" · ") ? undefined : Object.keys(summaryLabels).find((key) => body.startsWith(key));
  const count = note ? Number(note[1]) : 0;
  return (prefix ? summaryLabels[prefix] + body.slice(prefix.length) : body)
    + (note ? ` (${count} hidden field${count === 1 ? "" : "s"}: ${note[2].split("\u3001").join(", ")})` : "");
}

// The summary the server sends names the kind of external write; this only
// words it for the card. It never decides whether the write is allowed.
export function approvalKind(summary) {
  const text = String(summary || "").trim();
  const display = localizedSummary(text);
  if (text.includes(" · "))
    return { kind: "External MCP write", risk: "Writes to a third-party system through the platform gateway." };
  if (text.startsWith("git push"))
    return { kind: "git push", risk: "Pushes the local commits to the remote repository. Orqestra cannot undo the push." };
  if (Object.entries(repoWrites).some(([k, v]) => text.startsWith(k) || display.startsWith(v)))
    return {
      kind: display,
      summary: display,
      risk: "Creates or modifies records in the remote repository, where other people with access can see them.",
    };
  if (display.startsWith("HTTP write"))
    return { kind: display, summary: display, risk: "Sends a write request to an external service and may change its data." };
  if (Object.entries(releases).some(([k, v]) => text.startsWith(k) || display.startsWith(v)))
    return { kind: display, summary: display, risk: "Publishes the artifact to an external package or container registry." };
  if (display.startsWith("Cluster or infrastructure change"))
    return { kind: display, summary: display, risk: "Changes resources in an external cluster or infrastructure service." };
  return { kind: "External write", risk: "Writes to a system outside this conversation's sandbox." };
}

function waitedSeconds(item, now) {
  const created = Date.parse(item?.createdAt);
  if (!Number.isFinite(created) || created <= 0) return null;
  const seconds = Math.floor((now - created) / 1000);
  return seconds >= 0 ? seconds : null;
}

// A paused external write, shown where the reply is. The data belongs to
// useNativeApprovals so the status line and the tool rows agree with it.
export default function NativeApprovalPanel({ approvals, onChange }) {
  const items = approvals?.items || [];
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!items.length) return undefined;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [items.length]);
  const pendingIds = items.map((item) => item.id).join(",");
  useEffect(() => {
    onChange?.();
  }, [pendingIds]);
  const error = approvals?.error || "";
  const expired = approvals?.expired || "";
  const saving = approvals?.saving || "";
  const decide = approvals?.decide;
  if (!items.length && !error && !expired) return null;
  return (
    <section
      className="native-approvals"
      aria-label="External writes awaiting approval"
      aria-live="polite"
      data-count={items.length}
    >
      {items.map((item) => {
        const text = approvalCommandText(item.input);
        const { kind, risk, summary } = approvalKind(item.summary);
        const waited = waitedSeconds(item, now);
        return (
          <div className="native-approval" key={item.id} data-approval-id={item.id} data-tool={item.tool}>
            <div className="native-approval-head">
              <span className="native-approval-badge">Awaiting approval</span>
              <strong className="native-approval-summary" data-i18n-skip="">{summary || localizedSummary(item.summary) || "External write"}</strong>
              <span className="native-approval-kind" data-i18n-skip="">{kind}</span>
            </div>
            <div className="native-approval-meta">
              <span className="native-approval-tool" data-i18n-skip="" title={item.tool}>
                {item.tool}
              </span>
              {waited !== null ? (
                <span className="native-approval-wait">{`Waiting ${waited} ${waited === 1 ? "second" : "seconds"}`}</span>
              ) : null}
            </div>
            <pre className="native-approval-input" data-i18n-skip="">{text}</pre>
            {hasHiddenFields(text) ? (
              <p className="native-approval-hidden">Contains redacted sensitive fields</p>
            ) : null}
            <p className="native-approval-risk">
              <HarnessIcon name="warning" size={13} aria-hidden="true" />
              {risk}
            </p>
            <div className="native-approval-actions">
              <button
                type="button"
                className="is-deny"
                disabled={saving === item.id}
                onClick={() => decide?.(item, "deny")}
              >
                Reject
              </button>
              <button
                type="button"
                className="primary"
                disabled={saving === item.id}
                onClick={() => decide?.(item, "allow")}
              >
                Approve this action
              </button>
            </div>
            <p className="native-approval-expiry">
              This approval expires when the reply stops, the call is cancelled, or the wait times out.
            </p>
          </div>
        );
      })}
      {error ? (
        <p role="alert" className="native-approval-error">
          {error}
        </p>
      ) : null}
      {expired ? (
        <p role="status" className="native-approval-expired">
          {expired}
        </p>
      ) : null}
    </section>
  );
}
