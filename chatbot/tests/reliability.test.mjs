import { test } from "vitest";
import assert from "node:assert/strict";
import JSZip from "jszip";
import { createPresentation, presentationPages } from "../src/presentation.js";
import {
  partialReplyMessage,
  mergeEvents,
  restoreStream,
  collectArtifacts,
} from "../src/api.js";
import { conversationRunIDs } from "../src/runs.js";

test("PPT export creates editable OOXML slides with all page text", async () => {
  const source =
    "# Store Overview\nSubtitle\n\n---\n\n# Project Background\n- Accurate inventory\n- Order system\n\n---\n\n# Milestones\nPhase 1";
  const pptx = await createPresentation(source);
  const buffer = await pptx.write({ outputType: "nodebuffer" });
  const zip = await JSZip.loadAsync(buffer);
  assert.equal(presentationPages(source).length, 3);
  const slides = Object.keys(zip.files).filter((p) =>
    /^ppt\/slides\/slide\d+\.xml$/.test(p),
  );
  assert.equal(slides.length, 3);
  assert.match(
    await zip.file("ppt/slides/slide2.xml").async("string"),
    /Accurate inventory/,
  );
  assert.match(
    await zip.file("ppt/slides/slide3.xml").async("string"),
    /Phase 1/,
  );
  assert.ok(zip.file("[Content_Types].xml"));
  assert.equal(
    collectArtifacts({
      messages: [
        {
          role: "assistant",
          content: JSON.stringify({
            message: "```slides\n" + source + "\n```",
          }),
        },
      ],
    })[0].name.endsWith(".pptx"),
    true,
  );
});
test("snapshot plus future tokens restores all output, including partial draft text", () => {
  const state = restoreStream({
    sequence: 900,
    answer: "Old content",
    activity: [{ kind: "tool", id: "one", tool: "Read", detail: "README.md" }],
    draftJSON: '{"message":"First ',
    draftMessage: "First ",
  });
  const merged = mergeEvents(state, [
    { sequence: 901, data: { kind: "draftDelta", detail: 'line\\nSecond line"}' } },
  ]);
  assert.equal(merged.answer, "First line\nSecond line");
  assert.equal(merged.tools.length, 1);
  assert.equal(partialReplyMessage('{"message":"Hello\\u00'), "Hello");
});
test("only explicit conversation runs are considered; unconfirmed drafts do not start a rail", () => {
  const session = {
    runId: "run-1",
    messages: [
      {
        role: "assistant",
        runIds: ["run-2"],
        content: JSON.stringify({
          message: "Current run `run-3`",
          drafts: [
            {
              tool: "runs_start",
              saved: false,
              savedResult: { id: "run-ignored" },
            },
            {
              tool: "issues_dispatch",
              saved: true,
              savedResult: { runId: "run-4" },
            },
          ],
        }),
      },
    ],
  };
  assert.deepEqual(conversationRunIDs(session), [
    "run-1",
    "run-2",
    "run-4",
    "run-3",
  ]);
  assert.deepEqual(
    conversationRunIDs({
      messages: [
        { role: "assistant", content: '{"message":"Generated PPT","drafts":[]}' },
      ],
    }),
    [],
  );
});
