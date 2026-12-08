import React, { useEffect, useMemo, useRef, useState } from "react";
import HarnessIcon from "./HarnessIcon";
import { buildKnowledgeSummary } from "./knowledge-citations.js";

const DEFAULT_REF_LIMIT = 6;

function formatDocMeta(doc, useCitedLocators = false) {
  const source = doc.sourceName || doc.sourceId;
  const locators = useCitedLocators
    ? doc.citedLocators?.length
      ? doc.citedLocators
      : doc.locators
    : doc.locators;
  const parts = [];
  if (source && source !== doc.label) parts.push(`Knowledge base: ${source}`);
  if (locators?.length) parts.push(`Excerpts: ${locators.join(", ")}`);
  return parts.join(" · ");
}

function docStatusLabel(doc) {
  if (doc.used) return `[${doc.citeIndex}] Cited in the reply`;
  if (doc.readFull) return "Read in full · Uncited";
  return "Retrieved · Unused";
}

function docStatusClass(doc) {
  if (doc.used) return "is-used";
  if (doc.readFull) return "is-read";
  return "is-retrieved";
}

function emptyUsedMessage({
  allContentFailed,
  hasUnstructuredOnly,
  referencedCount,
  hasCatalogOnly,
}) {
  if (allContentFailed) return "The knowledge search failed and returned no usable documents.";
  if (referencedCount > 0) {
    return "The reply contains no explicit citations. The retrieved documents are listed below.";
  }
  if (hasUnstructuredOnly) {
    return "The search retrieved unstructured content without explicit citations.";
  }
  if (hasCatalogOnly) return "The search only looked up the knowledge catalog.";
  return "The search found no usable documents.";
}

export default function KnowledgeSources({
  knowledgeReads = [],
  text = "",
  summary: precomputedSummary = null,
  highlightedIndex = null,
  containerRef = null,
  title = "Knowledge sources",
  usedLabel = "Cited in the reply",
  defaultOpen = false,
}) {
  const [open, setOpen] = useState(defaultOpen);
  const [expandedRefs, setExpandedRefs] = useState(false);
  const localRef = useRef(null);
  const setSectionRef = (node) => {
    localRef.current = node;
    if (typeof containerRef === "function") {
      containerRef(node);
    } else if (containerRef && typeof containerRef === "object") {
      containerRef.current = node;
    }
  };
  const summary = useMemo(
    () => precomputedSummary || buildKnowledgeSummary(knowledgeReads, [text]),
    [precomputedSummary, knowledgeReads, text],
  );

  useEffect(() => {
    if (highlightedIndex != null) {
      setOpen(true);
    }
  }, [highlightedIndex]);

  useEffect(() => {
    if (!open || highlightedIndex == null) return;
    const row = localRef.current?.querySelector?.(
      `[data-cite-index="${highlightedIndex}"]`,
    );
    row?.scrollIntoView?.({ behavior: "smooth", block: "nearest" });
  }, [open, highlightedIndex]);

  if (!Array.isArray(knowledgeReads) || knowledgeReads.length === 0) {
    return null;
  }

  const {
    usedDocs,
    referencedDocs,
    hasCatalogOnly,
    allContentFailed,
    hasUnstructuredOnly,
  } = summary;
  const visibleRefs = expandedRefs
    ? referencedDocs
    : referencedDocs.slice(0, DEFAULT_REF_LIMIT);
  const hiddenCount = Math.max(0, referencedDocs.length - DEFAULT_REF_LIMIT);

  return (
    <section
      className={`knowledge-sources ${open ? "is-open" : "is-collapsed"}`}
      aria-label={title}
      ref={setSectionRef}
    >
      <button
        type="button"
        className="knowledge-sources-head knowledge-sources-toggle"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="knowledge-sources-title">
          <span
            className={`knowledge-sources-chevron ${open ? "is-open" : ""}`}
            aria-hidden="true"
          >
            ▸
          </span>
          <HarnessIcon name="layers" size={13} interactive={false} />
          <span>{title}</span>
        </span>
        <span className="knowledge-sources-counts">
          {`Cited: ${usedDocs.length} · Retrieved: ${referencedDocs.length}`}
        </span>
      </button>

      {open ? (
        <div className="knowledge-sources-drawer">
          <div className="knowledge-sources-group">
            <div className="knowledge-sources-label">{usedLabel}</div>
            {usedDocs.length > 0 ? (
              <ol className="knowledge-doc-list">
                {usedDocs.map((doc) => {
                  const meta = formatDocMeta(doc, true);
                  return (
                    <li
                      key={doc.key}
                      className={`knowledge-doc-row is-used-row ${
                        highlightedIndex === doc.citeIndex
                          ? "is-highlighted"
                          : ""
                      }`}
                      data-cite-index={doc.citeIndex}
                    >
                      <span className="knowledge-doc-index">
                        [{doc.citeIndex}]
                      </span>
                      <span className="knowledge-doc-main">
                        <span className="knowledge-doc-name" title={doc.label} data-i18n-skip="">
                          <HarnessIcon
                            name="doc"
                            size={12}
                            interactive={false}
                          />
                          <span>{doc.label}</span>
                        </span>
                        {meta ? (
                          <span className="knowledge-doc-meta" title={meta} data-i18n-skip="">
                            {meta}
                          </span>
                        ) : null}
                      </span>
                      {doc.readFull ? (
                        <span className="knowledge-doc-tag is-read">
                          Read in full
                        </span>
                      ) : null}
                    </li>
                  );
                })}
              </ol>
            ) : (
              <p className="knowledge-sources-empty">
                {emptyUsedMessage({
                  allContentFailed,
                  hasUnstructuredOnly,
                  referencedCount: referencedDocs.length,
                  hasCatalogOnly,
                })}
              </p>
            )}
          </div>

          {referencedDocs.length > 0 ? (
            <div className="knowledge-sources-group">
              <div className="knowledge-sources-label">
                {`Retrieved documents (${referencedDocs.length})`}
              </div>
              <ul className="knowledge-doc-list">
                {visibleRefs.map((doc) => {
                  const meta = formatDocMeta(doc, false);
                  return (
                    <li key={doc.key} className="knowledge-doc-row">
                      <span className="knowledge-doc-main">
                        <span className="knowledge-doc-name" title={doc.label} data-i18n-skip="">
                          <HarnessIcon
                            name="doc"
                            size={12}
                            interactive={false}
                          />
                          <span>{doc.label}</span>
                        </span>
                        {meta ? (
                          <span className="knowledge-doc-meta" title={meta} data-i18n-skip="">
                            {meta}
                          </span>
                        ) : null}
                      </span>
                      <span
                        className={`knowledge-doc-tag ${docStatusClass(doc)}`}
                      >
                        {docStatusLabel(doc)}
                      </span>
                    </li>
                  );
                })}
              </ul>
              {hiddenCount > 0 ? (
                <button
                  type="button"
                  className="knowledge-sources-more"
                  onClick={() => setExpandedRefs((v) => !v)}
                >
                  {expandedRefs
                    ? "Collapse"
                    : `Show ${hiddenCount} more`}
                </button>
              ) : null}
            </div>
          ) : null}

          <details className="knowledge-reads knowledge-reads-trace">
            <summary>{`Search calls (${knowledgeReads.length})`}</summary>
            {knowledgeReads.map((read) => {
              const citedEvs = (read.evidences || []).filter((ev) => ev.cited);
              const evText = citedEvs.length
                ? `Cited: ${citedEvs.length}`
                : read.evidences?.length
                  ? `Matches: ${read.evidences.length}`
                  : read.targets?.length
                    ? `Matches: ${read.targets.join(", ")}`
                    : "";
              return (
                <p key={read.id} data-i18n-skip="">
                  {[
                    read.serverId,
                    read.query ? `${read.tool} ("${read.query}")` : read.tool,
                    evText,
                    read.status,
                    read.cited ? "Cited in the reply" : "",
                    read.warning,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              );
            })}
          </details>
        </div>
      ) : null}
    </section>
  );
}
